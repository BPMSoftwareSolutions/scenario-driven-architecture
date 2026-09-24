using System.Globalization;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The C# entry's process-isolation profile. Storage proof controls for this
/// candidate provider, not a hostile-code sandbox. Credential lookup finishes
/// before this boundary. The physical entry installs the profile once; an
/// embedded caller owns its host profile.
///
/// Windows launch profiles. When the boot selects
/// <see cref="LowIntegrityProfile"/> (the Windows host default; boot
/// configuration or <see cref="SelectionEnvironmentVariable"/> may select
/// <see cref="OffProfile"/> or <see cref="AppContainerProfile"/>),
/// <see cref="PrepareLaunch"/> re-execs the entry through
/// <c>CreateRestrictedToken</c> with <c>DISABLE_MAX_PRIVILEGE</c>, sets the
/// token's integrity level to Low (<c>S-1-16-4096</c>), and starts the child
/// with <c>CreateProcessAsUser</c>. The re-exec'd child is the process whose
/// managed runtime starts under the restricted token. The OS mandatory
/// integrity policy then refuses every create/write/delete of a medium or high
/// integrity filesystem object (the install root, the user profile, the
/// vault, temp) while leaving reads, DPAPI unwrap, DNS and TLS untouched. The
/// exact residual allowance is recorded as
/// <see cref="FsWriteResidual"/>: objects explicitly labeled low integrity or
/// carrying a NULL DACL remain writable.
///
/// <see cref="AppContainerProfile"/> is the full profile. The launcher creates
/// or derives the per-user <c>sfx.scenario.kernel</c> AppContainer profile,
/// grants the container SID read/execute on the entry directory for the child's
/// lifetime (retiring the grant when the child exits so the install root's
/// admitted ACL is restored), stages the
/// declared vault ciphertext and wrapped key records into the container's own
/// storage, and starts the child with <c>STARTUPINFOEX</c> and
/// <c>PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES</c> carrying only the
/// <c>internetClient</c> capability. Host filesystem objects are then
/// unwritable at the OS (the container ACL is read-only) while DNS, TLS, the
/// managed runtime and DPAPI vault reads work; only the container's own
/// storage is writable. A selected profile that cannot be applied fails
/// closed; it never silently runs unconfined. Child creation is denied
/// separately by the Windows job object active-process limit.
///
/// Strictest-profile findings (recorded, not shipped): a plain
/// write-restricted token (<c>WRITE_RESTRICTED</c> with no restricting SIDs)
/// fails managed runtime init (STATUS_DLL_INIT_FAILED 0xC0000142); adding the
/// logon SID plus a logon-SID default DACL keeps the runtime alive but breaks
/// CNG (<c>BCrypt.dll</c> load 0x8007045A, so thread-pool/RNG init dies); and
/// adding <c>Everyone</c>/<c>Users</c> to the restricting SIDs restores CNG and
/// still refuses writes, but SChannel cannot acquire client credentials
/// ("No credentials are available in the security package"), which makes the
/// TLS database connection impossible. Low integrity remains the smallest
/// working write-denial fallback for this kernel; the write-restricted variant
/// remains owed to a host that can supply an SChannel-capable restricted token.
/// </summary>
public static class ProcessIsolation
{
    public const string OffProfile = "off";
    public const string LowIntegrityProfile = "low-integrity";
    public const string AppContainerProfile = "appcontainer";
    public const string SelectionEnvironmentVariable = "SIDEFX_PROCESS_ISOLATION";
    public const string ChildMarkerEnvironmentVariable = "SIDEFX_PROCESS_ISOLATION_CHILD";

    /// <summary>The residual write surface of the enforced low-integrity profile, verbatim.</summary>
    public const string FsWriteResidual =
        "objects explicitly labeled low integrity or carrying a NULL DACL remain writable";

    /// <summary>The low-integrity write denial mechanism, as recorded in the process evidence.</summary>
    public const string FsWriteMechanism = "windows-low-integrity-token";

    /// <summary>The AppContainer write denial mechanism, as recorded in the process evidence.</summary>
    public const string AppContainerFsWriteMechanism = "appcontainer";

    /// <summary>The single AppContainer capability the kernel declares: outbound network for the DB and TLS.</summary>
    public const string AppContainerCapability = "internetClient";

    public const string NotEnforcedMechanism = "NOT_ENFORCED_MANAGED_HOST";

    private const string AppContainerProfileName = "sfx.scenario.kernel";
    private const string AppContainerCapabilitySid = "S-1-15-3-1";
    private const int AlreadyExistsHResult = unchecked((int)0x800700B7);
    private const uint ExtendedStartupInfoPresent = 0x00080000;
    private const uint ProcThreadAttributeSecurityCapabilities = 0x00020009;
    private const uint SeGroupEnabled = 0x00000004;
    private const int TokenIsAppContainerClass = 29;
    private const int TokenCapabilitiesClass = 30;

    private const uint JobObjectLimitActiveProcess = 0x00000008;
    private const int JobObjectExtendedLimitInformationClass = 9;
    private const int TokenIntegrityLevelClass = 25;
    private const uint TokenAssignPrimary = 0x0001;
    private const uint TokenDuplicate = 0x0002;
    private const uint TokenQuery = 0x0008;
    private const uint TokenAdjustDefault = 0x0080;
    private const uint DisableMaxPrivilege = 0x00000001;
    private const uint SeGroupIntegrity = 0x00000020;
    private const uint StartfUseStdHandles = 0x00000100;
    private const uint DuplicateSameAccess = 0x00000002;
    private const uint Infinite = 0xFFFFFFFF;
    private const int StdInputHandle = -10;
    private const int StdOutputHandle = -11;
    private const int StdErrorHandle = -12;
    private const int MediumIntegrityRid = 0x2000;
    private const int ErrorSuccess = 0;

    private static readonly object Gate = new();
    private static IntPtr jobHandle = IntPtr.Zero;
    private static JsonObject? evidence;
    private static string? selectedProfile;
    private static string selectionSource = "host-default";

    public static bool ChildProcessBlocked
    {
        get
        {
            lock (Gate) return jobHandle != IntPtr.Zero;
        }
    }

    /// <summary>
    /// The physical entry's launch disposition: a child exit code to forward
    /// (the parent is the unconfined launcher), a failure the entry must refuse
    /// on, or the implicit continue (both null) when the process either runs
    /// unconfined by selection or already carries the launch profile.
    /// </summary>
    public sealed record Launch(int? ChildExitCode, string? Failure);

    /// <summary>
    /// Resolve the launch profile as data, and when a Windows profile is
    /// selected but this process is not yet confined, re-exec the entry under
    /// the selected token. A selected profile that cannot be applied fails
    /// closed; it never silently runs unconfined.
    /// </summary>
    public static Launch PrepareLaunch(string[] argv)
    {
        string profile;
        lock (Gate)
        {
            (profile, selectionSource) = ResolveProfile(argv);
            selectedProfile = profile;
        }
        if (profile.StartsWith("unsupported:", StringComparison.Ordinal))
            return new Launch(null, "PROCESS_ISOLATION_PROFILE_UNSUPPORTED:" + profile["unsupported:".Length..]);
        if (profile == AppContainerProfile)
        {
            if (!OperatingSystem.IsWindows())
                return new Launch(null, "WINDOWS_APPCONTAINER_IS_WINDOWS_ONLY");
            if (IsAppContainerToken())
                return new Launch(null, null);
            if (!string.IsNullOrEmpty(Environment.GetEnvironmentVariable(ChildMarkerEnvironmentVariable)))
                return new Launch(null, "PROCESS_ISOLATION_MARKER_WITHOUT_APPCONTAINER_TOKEN");
            var containerError = TryLaunchAppContainer(argv, out var containerExitCode);
            return containerError == ErrorSuccess
                ? new Launch((int)containerExitCode, null)
                : new Launch(null, "WINDOWS_APPCONTAINER_LAUNCH_FAILED:" + FailureCode(containerError));
        }
        if (profile != LowIntegrityProfile || !OperatingSystem.IsWindows())
            return new Launch(null, null);
        if (IsLowIntegrityToken())
            return new Launch(null, null);
        if (!string.IsNullOrEmpty(Environment.GetEnvironmentVariable(ChildMarkerEnvironmentVariable)))
            return new Launch(null, "PROCESS_ISOLATION_MARKER_WITHOUT_LOW_INTEGRITY_TOKEN");
        var error = TryLaunchLowIntegrity(argv, out var childExitCode);
        return error == ErrorSuccess
            ? new Launch((int)childExitCode, null)
            : new Launch(null, "WINDOWS_LOW_INTEGRITY_LAUNCH_FAILED:"
                + error.ToString(CultureInfo.InvariantCulture));
    }

    /// <summary>
    /// Install the profile and return its evidence. Idempotent: the first
    /// installation's evidence is returned for every later call. The evidence
    /// reports the mechanism actually in force: <c>fsWriteAllowed: false</c>
    /// only when the live write probe is denied by the OS under the enforced
    /// low-integrity or AppContainer token.
    /// </summary>
    public static JsonObject Install()
    {
        lock (Gate)
        {
            if (evidence is not null) return (JsonObject)evidence.DeepClone();
            var profile = selectedProfile;
            var source = selectionSource;
            if (profile is null) (profile, source) = ResolveProfile([]);
            var record = new JsonObject
            {
                ["profileSelection"] = profile,
                ["profileSelectionSource"] = source,
                ["childCalls"] = new JsonArray()
            };
            var appContainer = OperatingSystem.IsWindows() && IsAppContainerToken();
            var lowIntegrity = OperatingSystem.IsWindows() && !appContainer && IsLowIntegrityToken();
            var enforced = (appContainer || lowIntegrity) && ProbeWriteDenied(appContainer);
            if (appContainer && enforced)
            {
                record["fsWriteAllowed"] = false;
                record["fsWriteEnforcement"] = AppContainerFsWriteMechanism;
                record["fsWritePolicy"] =
                    "app container isolation: create/write/delete of host filesystem objects fails at the OS unless the object's ACL grants the app container SID; the declared vault ciphertext is served from a staged copy in the container's own storage, never the live vault";
                record["fsWriteCapabilities"] = CurrentCapabilities();
                record["fsWriteResidual"] = "the app container's own storage ("
                    + AppContainerStoragePath() + ") remains writable";
            }
            else if (lowIntegrity && enforced)
            {
                record["fsWriteAllowed"] = false;
                record["fsWriteEnforcement"] = FsWriteMechanism;
                record["fsWritePolicy"] =
                    "mandatory integrity no-write-up: create/write/delete of medium and high integrity filesystem objects fails at the OS";
                record["fsWriteResidual"] = FsWriteResidual;
            }
            else
            {
                record["fsWriteAllowed"] = true;
                record["fsWriteEnforcement"] = NotEnforcedMechanism;
                record["fsWriteGap"] = profile switch
                {
                    AppContainerProfile => OperatingSystem.IsWindows()
                        ? "WINDOWS_APPCONTAINER_WRITE_PROBE_ALLOWED"
                        : "WINDOWS_APPCONTAINER_IS_WINDOWS_ONLY",
                    LowIntegrityProfile => OperatingSystem.IsWindows()
                        ? "WINDOWS_LOW_INTEGRITY_LAUNCH_NOT_APPLIED"
                        : "WINDOWS_LOW_INTEGRITY_IS_WINDOWS_ONLY",
                    _ => "PROCESS_ISOLATION_PROFILE_OFF"
                };
            }
            if (OperatingSystem.IsWindows())
            {
                var error = TryInstallActiveProcessLimit();
                if (error == ErrorSuccess)
                {
                    record["childProcessAllowed"] = false;
                    record["childProcessMechanism"] = "windows-job-object-active-process-limit";
                }
                else
                {
                    record["childProcessAllowed"] = true;
                    record["childProcessMechanism"] = "UNAVAILABLE";
                    record["childProcessGap"] = "WINDOWS_JOB_OBJECT_NOT_INSTALLED:"
                        + error.ToString(CultureInfo.InvariantCulture);
                }
            }
            else
            {
                record["childProcessAllowed"] = true;
                record["childProcessMechanism"] = "UNAVAILABLE";
                record["childProcessGap"] = "CHILD_PROCESS_BLOCK_NOT_IMPLEMENTED_ON_"
                    + (OperatingSystem.IsMacOS() ? "MACOS" : OperatingSystem.IsLinux() ? "LINUX" : "HOST");
            }
            evidence = record;
            return (JsonObject)record.DeepClone();
        }
    }

    /// <summary>
    /// The profile evidence attached to every outcome. Until the physical entry
    /// installs the profile this is the record-only fallback, identical to the
    /// Python entry's record before its audit hook is installed.
    /// </summary>
    public static JsonObject Evidence()
    {
        lock (Gate)
        {
            return evidence is null
                ? new JsonObject { ["childCalls"] = new JsonArray() }
                : (JsonObject)evidence.DeepClone();
        }
    }

    /// <summary>
    /// The selected profile and the data that selected it. The environment
    /// declaration wins (an explicit operator choice), then the boot
    /// configuration's <c>processIsolation</c> key, then the host default
    /// (Windows selects low integrity; other hosts select off).
    /// </summary>
    private static (string Profile, string Source) ResolveProfile(string[] argv)
    {
        var declared = Environment.GetEnvironmentVariable(SelectionEnvironmentVariable);
        if (!string.IsNullOrWhiteSpace(declared))
            return (NormalizeProfile(declared), "environment:" + SelectionEnvironmentVariable);
        var configPath = OptionValue(argv, "--config");
        if (configPath is not null)
        {
            var full = Path.GetFullPath(configPath);
            try
            {
                if (JsonNode.Parse(File.ReadAllText(full).TrimStart('\uFEFF')) is JsonObject boot
                    && boot["processIsolation"]?.GetValue<string>() is { Length: > 0 } selection)
                    return (NormalizeProfile(selection), "boot-config:" + full);
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException
                or System.Text.Json.JsonException or InvalidOperationException or ArgumentException)
            {
                // An unreadable or malformed boot file is the carrier's concern;
                // this resolver records no selection from it.
            }
        }
        return (OperatingSystem.IsWindows() ? LowIntegrityProfile : OffProfile, "host-default");
    }

    private static string NormalizeProfile(string value) => value.Trim().ToLowerInvariant() switch
    {
        "off" or "none" => OffProfile,
        "low-integrity" or "low" => LowIntegrityProfile,
        "appcontainer" or "app-container" => AppContainerProfile,
        _ => "unsupported:" + value.Trim()
    };

    private static string? OptionValue(string[] argv, string option)
    {
        for (var index = 0; index < argv.Length; index++)
        {
            if (argv[index] == option && index + 1 < argv.Length) return argv[index + 1];
            if (argv[index].StartsWith(option + "=", StringComparison.Ordinal))
                return argv[index][(option.Length + 1)..];
        }
        return null;
    }

    private static bool IsLowIntegrityToken()
    {
        if (!OpenProcessToken(GetCurrentProcess(), TokenQuery, out var token)) return false;
        try
        {
            var integrity = CurrentIntegrityRid(token);
            return integrity is >= 0 and < MediumIntegrityRid;
        }
        finally { CloseHandle(token); }
    }

    private static int CurrentIntegrityRid(IntPtr token)
    {
        if (!GetTokenInformation(token, TokenIntegrityLevelClass, IntPtr.Zero, 0, out var size) && size == 0)
            return -1;
        var buffer = Marshal.AllocHGlobal((int)size);
        try
        {
            if (!GetTokenInformation(token, TokenIntegrityLevelClass, buffer, size, out _)) return -1;
            var sid = Marshal.ReadIntPtr(buffer);
            if (sid == IntPtr.Zero) return -1;
            var subAuthorityCount = Marshal.ReadByte(sid, 1);
            if (subAuthorityCount == 0) return -1;
            return Marshal.ReadInt32(sid, 8 + (subAuthorityCount - 1) * 4);
        }
        finally { Marshal.FreeHGlobal(buffer); }
    }

    /// <summary>
    /// A live probe of the enforced write policy. The low-integrity profile
    /// probes the ordinary user temp path; the AppContainer profile probes the
    /// entry directory, a host path outside the container's own writable
    /// storage. The profile claims write denial only when that create fails.
    /// </summary>
    private static bool ProbeWriteDenied(bool appContainer)
    {
        var root = appContainer ? AppContext.BaseDirectory : Path.GetTempPath();
        var probe = Path.Combine(root, ".sfx-process-isolation-probe-" + Guid.NewGuid().ToString("N"));
        try
        {
            using (var stream = new FileStream(probe, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                stream.WriteByte(0);
            try { File.Delete(probe); } catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            return false;
        }
        catch (Exception error) when (error is UnauthorizedAccessException or IOException
            or NotSupportedException or System.Security.SecurityException)
        {
            // A fresh GUID path cannot collide, so any failed create is a
            // denial, not an address conflict.
            return true;
        }
    }

    private static bool IsAppContainerToken()
    {
        if (!OpenProcessToken(GetCurrentProcess(), TokenQuery, out var token)) return false;
        try
        {
            var buffer = Marshal.AllocHGlobal(sizeof(int));
            try
            {
                return GetTokenInformation(token, TokenIsAppContainerClass, buffer, sizeof(int), out _)
                    && Marshal.ReadInt32(buffer) != 0;
            }
            finally { Marshal.FreeHGlobal(buffer); }
        }
        finally { CloseHandle(token); }
    }

    /// <summary>
    /// The capability SIDs actually present in the current token, under their
    /// declared names where one is known. Truthful evidence: the list comes
    /// from the token, not from the launch request.
    /// </summary>
    private static JsonArray CurrentCapabilities()
    {
        var result = new JsonArray();
        if (!OpenProcessToken(GetCurrentProcess(), TokenQuery, out var token)) return result;
        try
        {
            GetTokenInformation(token, TokenCapabilitiesClass, IntPtr.Zero, 0, out var size);
            if (size == 0) return result;
            var buffer = Marshal.AllocHGlobal((int)size);
            try
            {
                if (!GetTokenInformation(token, TokenCapabilitiesClass, buffer, size, out _)) return result;
                var count = Marshal.ReadInt32(buffer);
                var offset = IntPtr.Size == 8 ? 8 : 4;
                var stride = Marshal.SizeOf<SidAndAttributes>();
                for (var index = 0; index < count; index++)
                {
                    var sid = Marshal.ReadIntPtr(buffer, offset + index * stride);
                    if (sid == IntPtr.Zero) continue;
                    if (!ConvertSidToStringSid(sid, out var text)) continue;
                    try
                    {
                        var value = Marshal.PtrToStringUni(text) ?? string.Empty;
                        result.Add(CapabilityNames.TryGetValue(value, out var name) ? name : value);
                    }
                    finally { LocalFree(text); }
                }
            }
            finally { Marshal.FreeHGlobal(buffer); }
        }
        finally { CloseHandle(token); }
        return result;
    }

    private static readonly Dictionary<string, string> CapabilityNames = new(StringComparer.Ordinal)
    {
        ["S-1-15-3-1"] = "internetClient",
        ["S-1-15-3-2"] = "internetClientServer",
        ["S-1-15-3-3"] = "privateNetworkClientServer",
        ["S-1-15-3-4"] = "documentsLibrary",
        ["S-1-15-3-5"] = "picturesLibrary",
        ["S-1-15-3-6"] = "videosLibrary",
        ["S-1-15-3-7"] = "musicLibrary",
        ["S-1-15-3-8"] = "enterpriseAuthentication",
        ["S-1-15-3-9"] = "sharedUserCertificates",
        ["S-1-15-3-10"] = "removableStorage"
    };

    /// <summary>The container's own storage root: its redirected LOCALAPPDATA.</summary>
    private static string AppContainerStoragePath() =>
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);

    /// <summary>The launcher-visible path of the container's storage root.</summary>
    private static string AppContainerLauncherStoragePath() =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Packages", AppContainerProfileName, "AC");

    private static string FailureCode(int value) => value < 0
        ? "0x" + value.ToString("X8", CultureInfo.InvariantCulture)
        : value.ToString(CultureInfo.InvariantCulture);

    private static int TryLaunchLowIntegrity(string[] argv, out uint childExitCode)
    {
        childExitCode = 0;
        if (!OpenProcessToken(GetCurrentProcess(),
                TokenAssignPrimary | TokenDuplicate | TokenQuery | TokenAdjustDefault, out var current))
            return LastError();
        IntPtr low = IntPtr.Zero;
        var handles = new List<IntPtr>();
        try
        {
            if (!CreateRestrictedToken(current, DisableMaxPrivilege, 0, IntPtr.Zero, 0, IntPtr.Zero,
                    0, IntPtr.Zero, out low))
                return LastError();
            var integrityError = SetLowIntegrity(low);
            if (integrityError != ErrorSuccess) return integrityError;
            var (application, commandLine) = ChildCommandLine(argv);
            var startup = new StartupInfo { Cb = Marshal.SizeOf<StartupInfo>(), Flags = StartfUseStdHandles };
            startup.StdInput = DuplicateInheritable(GetStdHandle(StdInputHandle), handles);
            startup.StdOutput = DuplicateInheritable(GetStdHandle(StdOutputHandle), handles);
            startup.StdError = DuplicateInheritable(GetStdHandle(StdErrorHandle), handles);
            // The child is identified by the launch marker; combined with the
            // token check above, the entry never re-execs itself in a loop.
            Environment.SetEnvironmentVariable(ChildMarkerEnvironmentVariable, "1");
            if (!CreateProcessAsUser(low, application, commandLine, IntPtr.Zero, IntPtr.Zero, true, 0,
                    IntPtr.Zero, Environment.CurrentDirectory, ref startup, out var process))
                return LastError();
            handles.Add(process.Process);
            handles.Add(process.Thread);
            WaitForSingleObject(process.Process, Infinite);
            if (!GetExitCodeProcess(process.Process, out childExitCode)) return LastError();
            return ErrorSuccess;
        }
        finally
        {
            if (low != IntPtr.Zero) CloseHandle(low);
            CloseHandle(current);
            foreach (var handle in handles) CloseHandle(handle);
        }
    }

    /// <summary>
    /// Launch the entry in the per-user AppContainer. The profile is created on
    /// first use (or derived when it already exists), the container SID is
    /// granted read/execute on the entry directory for the child's lifetime
    /// (removed again when this method returns, on every path), the declared
    /// vault ciphertext and wrapped key records are staged into the container's
    /// own storage, and the child receives only the internetClient capability.
    /// Any failure is returned for the entry to refuse on.
    /// </summary>
    [System.Runtime.Versioning.SupportedOSPlatform("windows")]
    private static int TryLaunchAppContainer(string[] argv, out uint childExitCode)
    {
        childExitCode = 0;
        IntPtr profileSid = IntPtr.Zero;
        IntPtr capabilitySid = IntPtr.Zero;
        IntPtr capabilityEntry = IntPtr.Zero;
        IntPtr capabilities = IntPtr.Zero;
        IntPtr attributeList = IntPtr.Zero;
        var handles = new List<IntPtr>();
        try
        {
            var profileError = EnsureAppContainerProfile(out profileSid);
            if (profileError != ErrorSuccess) return profileError;
            var preparationError = PrepareAppContainerHost(profileSid);
            if (preparationError != ErrorSuccess) return preparationError;
            if (!ConvertStringSidToSid(AppContainerCapabilitySid, out capabilitySid)) return LastError();
            capabilityEntry = Marshal.AllocHGlobal(Marshal.SizeOf<SidAndAttributes>());
            Marshal.StructureToPtr(new SidAndAttributes { Sid = capabilitySid, Attributes = SeGroupEnabled },
                capabilityEntry, false);
            capabilities = Marshal.AllocHGlobal(Marshal.SizeOf<SecurityCapabilities>());
            Marshal.StructureToPtr(new SecurityCapabilities
            {
                AppContainerSid = profileSid,
                Capabilities = capabilityEntry,
                CapabilityCount = 1,
                Reserved = 0
            }, capabilities, false);
            IntPtr size = IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
            attributeList = Marshal.AllocHGlobal(size);
            if (!InitializeProcThreadAttributeList(attributeList, 1, 0, ref size)) return LastError();
            if (!UpdateProcThreadAttribute(attributeList, 0, (IntPtr)ProcThreadAttributeSecurityCapabilities,
                    capabilities, (IntPtr)Marshal.SizeOf<SecurityCapabilities>(), IntPtr.Zero, IntPtr.Zero))
                return LastError();
            var (application, commandLine) = ChildCommandLine(argv);
            var startup = new StartupInfoEx
            {
                StartupInfo = new StartupInfo
                {
                    Cb = Marshal.SizeOf<StartupInfoEx>(),
                    Flags = StartfUseStdHandles,
                    StdInput = DuplicateInheritable(GetStdHandle(StdInputHandle), handles),
                    StdOutput = DuplicateInheritable(GetStdHandle(StdOutputHandle), handles),
                    StdError = DuplicateInheritable(GetStdHandle(StdErrorHandle), handles)
                },
                AttributeList = attributeList
            };
            // The child is identified by the launch marker; combined with the
            // token check above, the entry never re-execs itself in a loop.
            Environment.SetEnvironmentVariable(ChildMarkerEnvironmentVariable, "1");
            if (!CreateProcess(application, commandLine, IntPtr.Zero, IntPtr.Zero, true,
                    ExtendedStartupInfoPresent, IntPtr.Zero, Environment.CurrentDirectory, ref startup, out var process))
                return LastError();
            handles.Add(process.Process);
            handles.Add(process.Thread);
            WaitForSingleObject(process.Process, Infinite);
            if (!GetExitCodeProcess(process.Process, out childExitCode)) return LastError();
            return ErrorSuccess;
        }
        finally
        {
            // The package-SID grant exists only for the container child's
            // lifetime; retirement happens on every exit path (child exit,
            // launch failure, staging failure, abort).
            if (profileSid != IntPtr.Zero) RemoveAppContainerHostGrant(profileSid);
            if (attributeList != IntPtr.Zero)
            {
                DeleteProcThreadAttributeList(attributeList);
                Marshal.FreeHGlobal(attributeList);
            }
            if (capabilities != IntPtr.Zero) Marshal.FreeHGlobal(capabilities);
            if (capabilityEntry != IntPtr.Zero) Marshal.FreeHGlobal(capabilityEntry);
            if (capabilitySid != IntPtr.Zero) LocalFree(capabilitySid);
            if (profileSid != IntPtr.Zero) FreeSid(profileSid);
            foreach (var handle in handles) CloseHandle(handle);
        }
    }

    [System.Runtime.Versioning.SupportedOSPlatform("windows")]
    private static int EnsureAppContainerProfile(out IntPtr profileSid)
    {
        profileSid = IntPtr.Zero;
        var result = CreateAppContainerProfile(AppContainerProfileName, AppContainerProfileName,
            "SideFX scenario kernel process isolation", IntPtr.Zero, 0, out profileSid);
        if (result == AlreadyExistsHResult)
            result = DeriveAppContainerSidFromAppContainerName(AppContainerProfileName, out profileSid);
        return result;
    }

    [System.Runtime.Versioning.SupportedOSPlatform("windows")]
    private static int PrepareAppContainerHost(IntPtr profileSid)
    {
        try
        {
            var identifier = new SecurityIdentifier(profileSid);
            var entryDirectory = new DirectoryInfo(AppContext.BaseDirectory);
            var security = entryDirectory.GetAccessControl();
            // Idempotent grant: a prior crashed launch can leave the package-SID
            // ACE behind, so drop any stale instance before adding this run's.
            security.RemoveAccessRule(ContainerReadExecuteRule(identifier));
            security.AddAccessRule(ContainerReadExecuteRule(identifier));
            entryDirectory.SetAccessControl(security);
            StageVaultForContainer();
            return ErrorSuccess;
        }
        catch (Exception error) when (error is UnauthorizedAccessException or IOException
            or System.Security.SecurityException or PlatformNotSupportedException)
        {
            return error.HResult == 0 ? -1 : error.HResult;
        }
    }

    /// <summary>
    /// Retire the AppContainer grant installed by
    /// <see cref="PrepareAppContainerHost"/>. The grant must live only while the
    /// container child runs: a persistent derived package-SID ACE makes the
    /// entry objects unopenable by every later low-integrity token (the
    /// apphost's own path resolution fails with <c>ERROR_ACCESS_DENIED</c> and
    /// the entry refuses with <c>0x80008085</c>), while medium-integrity and the
    /// container itself remain unaffected. Removing the explicit rule restores
    /// the directory's admitted DACL and the inherited ACEs on the entry files.
    /// Best effort: the child's disposition is already decided here, and a
    /// residual grant is caught by the conformance lifecycle test.
    /// </summary>
    [System.Runtime.Versioning.SupportedOSPlatform("windows")]
    private static void RemoveAppContainerHostGrant(IntPtr profileSid)
    {
        try
        {
            var identifier = new SecurityIdentifier(profileSid);
            var entryDirectory = new DirectoryInfo(AppContext.BaseDirectory);
            var security = entryDirectory.GetAccessControl();
            if (security.RemoveAccessRule(ContainerReadExecuteRule(identifier)))
                entryDirectory.SetAccessControl(security);
        }
        catch (Exception error) when (error is UnauthorizedAccessException or IOException
            or System.Security.SecurityException or PlatformNotSupportedException)
        {
            // The grant is retired on the next launch through the idempotent
            // grant path; a failure here must not replace the child's result.
        }
    }

    [System.Runtime.Versioning.SupportedOSPlatform("windows")]
    private static FileSystemAccessRule ContainerReadExecuteRule(SecurityIdentifier identifier) =>
        new(identifier, FileSystemRights.ReadAndExecute,
            InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None,
            AccessControlType.Allow);

    /// <summary>
    /// Copy the declared vault and key records (ciphertext and wrapped key
    /// handles only) into the container's redirected LOCALAPPDATA. The
    /// container reads the staged copy; the live vault stays outside the
    /// container and is never granted to it.
    /// </summary>
    [System.Runtime.Versioning.SupportedOSPlatform("windows")]
    private static void StageVaultForContainer()
    {
        var storage = Path.Combine(AppContainerLauncherStoragePath(), "sfx");
        var realVault = Path.GetFullPath(CredentialStore.ExpandEnvironmentReferences(
            CredentialRealization.DefaultVaultStoreLocator()));
        var realKeyRoot = CredentialRealization.DefaultKeyRoot();
        var vaultDestination = Path.Combine(storage, "vault");
        var keyDestination = Path.Combine(storage, "credential-vault-keys");
        StageContainerDirectory(realVault, vaultDestination);
        StageContainerDirectory(realKeyRoot, keyDestination);
        // The container resolves %LOCALAPPDATA% to its own storage, so the
        // deterministic key-record id it computes names the staged vault, not
        // the live one. Stage the live record under that id as well.
        var liveRecord = CredentialRealization.KeyRecordPath(realVault, realKeyRoot);
        var containerRecord = Path.Combine(keyDestination,
            CredentialRealization.KeyRecordId(vaultDestination) + ".json");
        if (File.Exists(liveRecord)) File.Copy(liveRecord, containerRecord, overwrite: true);
    }

    [System.Runtime.Versioning.SupportedOSPlatform("windows")]
    private static void StageContainerDirectory(string source, string destination)
    {
        if (Directory.Exists(destination)) Directory.Delete(destination, recursive: true);
        if (!Directory.Exists(source)) return;
        Directory.CreateDirectory(destination);
        foreach (var file in Directory.EnumerateFiles(source, "*", SearchOption.TopDirectoryOnly))
            File.Copy(file, Path.Combine(destination, Path.GetFileName(file)), overwrite: true);
    }

    private static (string Application, StringBuilder CommandLine) ChildCommandLine(string[] argv)
    {
        var application = Environment.ProcessPath!;
        var hostedByDotnet = Path.GetFileNameWithoutExtension(application)
            .Equals("dotnet", StringComparison.OrdinalIgnoreCase);
        // A `dotnet exec ScenarioKernel.dll` host needs the managed entry on the
        // child command line; an apphost (KernelEntry.exe) does not.
        var arguments = hostedByDotnet
            ? new[] { Environment.GetCommandLineArgs()[0] }.Concat(argv)
            : argv;
        var commandLine = new StringBuilder();
        commandLine.Append(Quote(application));
        foreach (var argument in arguments) commandLine.Append(' ').Append(Quote(argument));
        return (application, commandLine);
    }

    private static string Quote(string value)
    {
        if (value.Length > 0 && value.IndexOfAny([' ', '\t', '"']) < 0) return value;
        var builder = new StringBuilder("\"");
        var backslashes = 0;
        foreach (var character in value)
        {
            if (character == '\\') { backslashes++; continue; }
            if (character == '"')
            {
                builder.Append('\\', backslashes * 2 + 1).Append('"');
                backslashes = 0;
                continue;
            }
            builder.Append('\\', backslashes).Append(character);
            backslashes = 0;
        }
        return builder.Append('\\', backslashes * 2).Append('"').ToString();
    }

    private static int SetLowIntegrity(IntPtr token)
    {
        if (!ConvertStringSidToSid("S-1-16-4096", out var sid)) return LastError();
        try
        {
            var size = Marshal.SizeOf<SidAndAttributes>();
            var label = Marshal.AllocHGlobal(size);
            try
            {
                Marshal.StructureToPtr(new SidAndAttributes { Sid = sid, Attributes = SeGroupIntegrity }, label, false);
                return SetTokenInformation(token, TokenIntegrityLevelClass, label, (uint)size)
                    ? ErrorSuccess
                    : LastError();
            }
            finally { Marshal.FreeHGlobal(label); }
        }
        finally { LocalFree(sid); }
    }

    private static IntPtr DuplicateInheritable(IntPtr handle, List<IntPtr> handles)
    {
        if (handle == IntPtr.Zero || handle == new IntPtr(-1)) return handle;
        if (!DuplicateHandle(GetCurrentProcess(), handle, GetCurrentProcess(), out var duplicate,
                0, true, DuplicateSameAccess))
            return handle;
        handles.Add(duplicate);
        return duplicate;
    }

    private static int TryInstallActiveProcessLimit()
    {
        var job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) return LastError();
        var information = new JobObjectExtendedLimitInformation();
        information.BasicLimitInformation.LimitFlags = JobObjectLimitActiveProcess;
        information.BasicLimitInformation.ActiveProcessLimit = 1;
        var size = Marshal.SizeOf<JobObjectExtendedLimitInformation>();
        var buffer = Marshal.AllocHGlobal(size);
        try
        {
            Marshal.StructureToPtr(information, buffer, false);
            if (!SetInformationJobObject(job, JobObjectExtendedLimitInformationClass, buffer, (uint)size))
            {
                var error = LastError();
                CloseHandle(job);
                return error;
            }
            if (!AssignProcessToJobObject(job, GetCurrentProcess()))
            {
                var error = LastError();
                CloseHandle(job);
                return error;
            }
            // The job object's restrictions live while a handle is open; the
            // static handle keeps the active-process limit in force for the
            // lifetime of the kernel process.
            jobHandle = job;
            return ErrorSuccess;
        }
        finally
        {
            Marshal.FreeHGlobal(buffer);
        }
    }

    private static int LastError()
    {
        var error = Marshal.GetLastWin32Error();
        return error == 0 ? -1 : error;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct SidAndAttributes
    {
        public IntPtr Sid;
        public uint Attributes;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct SecurityCapabilities
    {
        public IntPtr AppContainerSid;
        public IntPtr Capabilities;
        public uint CapabilityCount;
        public uint Reserved;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct StartupInfo
    {
        public int Cb;
        public string? Reserved;
        public string? Desktop;
        public string? Title;
        public int X;
        public int Y;
        public int XSize;
        public int YSize;
        public int XCountChars;
        public int YCountChars;
        public int FillAttribute;
        public uint Flags;
        public short ShowWindow;
        public short Reserved2;
        public IntPtr Reserved2Ptr;
        public IntPtr StdInput;
        public IntPtr StdOutput;
        public IntPtr StdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct StartupInfoEx
    {
        public StartupInfo StartupInfo;
        public IntPtr AttributeList;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInformation
    {
        public IntPtr Process;
        public IntPtr Thread;
        public int ProcessId;
        public int ThreadId;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IoCounters
    {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JobObjectBasicLimitInformation
    {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JobObjectExtendedLimitInformation
    {
        public JobObjectBasicLimitInformation BasicLimitInformation;
        public IoCounters IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr jobAttributes, string? name);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetInformationJobObject(IntPtr job, int informationClass, IntPtr information, uint informationLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CloseHandle(IntPtr handle);

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetStdHandle(int standardHandle);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool DuplicateHandle(IntPtr sourceProcess, IntPtr sourceHandle, IntPtr targetProcess,
        out IntPtr targetHandle, uint desiredAccess, [MarshalAs(UnmanagedType.Bool)] bool inheritHandle, uint options);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetExitCodeProcess(IntPtr process, out uint exitCode);

    [DllImport("kernel32.dll")]
    private static extern IntPtr LocalFree(IntPtr memory);

    [DllImport("advapi32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool OpenProcessToken(IntPtr process, uint desiredAccess, out IntPtr token);

    [DllImport("advapi32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CreateRestrictedToken(IntPtr existingToken, uint flags, uint disableSidCount,
        IntPtr sidsToDisable, uint deletePrivilegeCount, IntPtr privilegesToDelete, uint restrictedSidCount,
        IntPtr sidsToRestrict, out IntPtr newToken);

    [DllImport("advapi32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetTokenInformation(IntPtr token, int informationClass, IntPtr information, uint informationLength);

    [DllImport("advapi32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetTokenInformation(IntPtr token, int informationClass, IntPtr information,
        uint informationLength, out uint returnLength);

    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool ConvertStringSidToSid(string stringSid, out IntPtr sid);

    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CreateProcessAsUser(IntPtr token, string? applicationName, StringBuilder commandLine,
        IntPtr processAttributes, IntPtr threadAttributes, [MarshalAs(UnmanagedType.Bool)] bool inheritHandles,
        uint creationFlags, IntPtr environment, string? currentDirectory, ref StartupInfo startupInfo,
        out ProcessInformation processInformation);

    [DllImport("userenv.dll", CharSet = CharSet.Unicode)]
    private static extern int CreateAppContainerProfile(string appContainerName, string displayName,
        string description, IntPtr capabilities, uint capabilityCount, out IntPtr appContainerSid);

    [DllImport("userenv.dll", CharSet = CharSet.Unicode)]
    private static extern int DeriveAppContainerSidFromAppContainerName(string appContainerName, out IntPtr appContainerSid);

    [DllImport("advapi32.dll")]
    private static extern IntPtr FreeSid(IntPtr sid);

    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool ConvertSidToStringSid(IntPtr sid, out IntPtr stringSid);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool InitializeProcThreadAttributeList(IntPtr attributeList, int attributeCount,
        int flags, ref IntPtr size);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool UpdateProcThreadAttribute(IntPtr attributeList, uint flags, IntPtr attribute,
        IntPtr value, IntPtr size, IntPtr previousValue, IntPtr returnSize);

    [DllImport("kernel32.dll")]
    private static extern void DeleteProcThreadAttributeList(IntPtr attributeList);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CreateProcess(string? applicationName, StringBuilder commandLine,
        IntPtr processAttributes, IntPtr threadAttributes, [MarshalAs(UnmanagedType.Bool)] bool inheritHandles,
        uint creationFlags, IntPtr environment, string? currentDirectory, ref StartupInfoEx startupInfo,
        out ProcessInformation processInformation);
}
