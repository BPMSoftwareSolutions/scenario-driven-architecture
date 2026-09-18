using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The C# entry's process-isolation profile. Storage proof controls for this
/// candidate provider, not a hostile-code sandbox. Credential lookup finishes
/// before this boundary. The physical entry installs the profile once; an
/// embedded caller owns its host profile.
///
/// Windows launch profile: when the boot selects
/// <see cref="LowIntegrityProfile"/> (the Windows host default; boot
/// configuration or <see cref="SelectionEnvironmentVariable"/> may select
/// <see cref="OffProfile"/>), <see cref="PrepareLaunch"/> re-execs the entry
/// through <c>CreateRestrictedToken</c> with <c>DISABLE_MAX_PRIVILEGE</c>, sets
/// the token's integrity level to Low (<c>S-1-16-4096</c>), and starts the
/// child with <c>CreateProcessAsUser</c>. The re-exec'd child is the process
/// whose managed runtime starts under the restricted token. The OS mandatory
/// integrity policy then refuses every create/write/delete of a medium or high
/// integrity filesystem object (the install root, the user profile, the
/// vault, temp) while leaving reads, DPAPI unwrap, DNS and TLS untouched. The
/// exact residual allowance is recorded as
/// <see cref="FsWriteResidual"/>: objects explicitly labeled low integrity or
/// carrying a NULL DACL remain writable. Child creation is denied separately
/// by the Windows job object active-process limit.
///
/// Strictest-profile findings (recorded, not shipped): a plain
/// write-restricted token (<c>WRITE_RESTRICTED</c> with no restricting SIDs)
/// fails managed runtime init (STATUS_DLL_INIT_FAILED 0xC0000142); adding the
/// logon SID plus a logon-SID default DACL keeps the runtime alive but breaks
/// CNG (<c>BCrypt.dll</c> load 0x8007045A, so thread-pool/RNG init dies); and
/// adding <c>Everyone</c>/<c>Users</c> to the restricting SIDs restores CNG and
/// still refuses writes, but SChannel cannot acquire client credentials
/// ("No credentials are available in the security package"), which makes the
/// TLS database connection impossible. Low integrity is therefore the smallest
/// working write-denial profile for this kernel; the write-restricted variant
/// remains owed to a host that can supply an SChannel-capable restricted token.
/// </summary>
public static class ProcessIsolation
{
    public const string OffProfile = "off";
    public const string LowIntegrityProfile = "low-integrity";
    public const string SelectionEnvironmentVariable = "SIDEFX_PROCESS_ISOLATION";
    public const string ChildMarkerEnvironmentVariable = "SIDEFX_PROCESS_ISOLATION_CHILD";

    /// <summary>The residual write surface of the enforced profile, verbatim.</summary>
    public const string FsWriteResidual =
        "objects explicitly labeled low integrity or carrying a NULL DACL remain writable";

    /// <summary>The write denial mechanism, as recorded in the process evidence.</summary>
    public const string FsWriteMechanism = "windows-low-integrity-token";

    public const string NotEnforcedMechanism = "NOT_ENFORCED_MANAGED_HOST";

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
    /// Resolve the launch profile as data, and when the Windows low-integrity
    /// profile is selected but this process is not yet confined, re-exec the
    /// entry under the restricted token. A selected profile that cannot be
    /// applied fails closed; it never silently runs unconfined.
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
    /// only when the token is low integrity and a live write probe is denied by
    /// the OS.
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
            var enforced = OperatingSystem.IsWindows() && IsLowIntegrityToken() && ProbeWriteDenied();
            if (enforced)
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
                record["fsWriteGap"] = profile == LowIntegrityProfile
                    ? OperatingSystem.IsWindows()
                        ? "WINDOWS_LOW_INTEGRITY_LAUNCH_NOT_APPLIED"
                        : "WINDOWS_LOW_INTEGRITY_IS_WINDOWS_ONLY"
                    : "PROCESS_ISOLATION_PROFILE_OFF";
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
    /// A live probe of the mandatory write policy: the profile claims write
    /// denial only when an ordinary user-writable path refuses a create.
    /// </summary>
    private static bool ProbeWriteDenied()
    {
        var probe = Path.Combine(Path.GetTempPath(), ".sfx-process-isolation-probe-" + Guid.NewGuid().ToString("N"));
        try
        {
            using (var stream = new FileStream(probe, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                stream.WriteByte(0);
            try { File.Delete(probe); } catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            return false;
        }
        catch (UnauthorizedAccessException) { return true; }
        catch (Exception error) when (error is IOException or NotSupportedException or System.Security.SecurityException)
        {
            return false;
        }
    }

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
}
