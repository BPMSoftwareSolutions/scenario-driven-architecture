using System.Globalization;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The C# entry's process-isolation profile. Storage proof controls for this
/// candidate provider, not a hostile-code sandbox. Credential lookup finishes
/// before this boundary. The physical entry installs the profile once; an
/// embedded caller owns its host profile.
///
/// Honest subset: on Windows the process joins a job object whose active
/// process limit is one, so a child-process call from the kernel fails at the
/// OS. .NET exposes no managed in-process filesystem-write interception and no
/// restricted-token or AppContainer mechanism for an already-running process,
/// so filesystem write denial is not enforced by this profile; it is recorded
/// as an exact gap owed to the host launch profile.
/// </summary>
public static class ProcessIsolation
{
    private const uint JobObjectLimitActiveProcess = 0x00000008;
    private const int JobObjectExtendedLimitInformationClass = 9;
    private const int ErrorSuccess = 0;

    private static readonly object Gate = new();
    private static IntPtr jobHandle = IntPtr.Zero;
    private static JsonObject? evidence;

    public static bool ChildProcessBlocked
    {
        get
        {
            lock (Gate) return jobHandle != IntPtr.Zero;
        }
    }

    /// <summary>
    /// Install the profile and return its evidence. Idempotent: the first
    /// installation's evidence is returned for every later call.
    /// </summary>
    public static JsonObject Install()
    {
        lock (Gate)
        {
            if (evidence is not null) return (JsonObject)evidence.DeepClone();
            var profile = new JsonObject
            {
                ["fsWriteAllowed"] = true,
                ["fsWriteEnforcement"] = "NOT_ENFORCED_MANAGED_HOST",
                ["fsWriteGap"] =
                    "NO_MANAGED_IN_PROCESS_WRITE_INTERCEPTION; OS-level write denial requires a restricted-token or AppContainer launch",
                ["childCalls"] = new JsonArray()
            };
            if (OperatingSystem.IsWindows())
            {
                var error = TryInstallActiveProcessLimit();
                if (error == ErrorSuccess)
                {
                    profile["childProcessAllowed"] = false;
                    profile["childProcessMechanism"] = "windows-job-object-active-process-limit";
                }
                else
                {
                    profile["childProcessAllowed"] = true;
                    profile["childProcessMechanism"] = "UNAVAILABLE";
                    profile["childProcessGap"] = "WINDOWS_JOB_OBJECT_NOT_INSTALLED:"
                        + error.ToString(CultureInfo.InvariantCulture);
                }
            }
            else
            {
                profile["childProcessAllowed"] = true;
                profile["childProcessMechanism"] = "UNAVAILABLE";
                profile["childProcessGap"] = "CHILD_PROCESS_BLOCK_NOT_IMPLEMENTED_ON_"
                    + (OperatingSystem.IsMacOS() ? "MACOS" : OperatingSystem.IsLinux() ? "LINUX" : "HOST");
            }
            evidence = profile;
            return (JsonObject)profile.DeepClone();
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
}
