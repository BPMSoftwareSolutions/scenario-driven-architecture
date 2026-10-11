param([Parameter(ValueFromRemainingArguments=$true)][string[]]$rest)

if ($null -eq $rest) { $rest = @() }

# Process/argv carrier. Capability meaning and timing presentation policy remain
# in the selected kernel's authority. The operator surface carries the declared
# scenario output only: the launcher forwards the kernel's SFX_OBSERVATION and
# SFX_TIMING events to the declared observability sink in memory and never
# prints them. Traces never contain argv or bodies.
$taskEntryWall = [DateTime]::Now
$taskClock = [Diagnostics.Stopwatch]::StartNew()
# An interactive PowerShell process can predate this command by hours.
# Its age is not command startup. Without the cmd entry sample, this script
# entry is the first available command boundary; pre-entry time is unmeasured.
$taskStartup = 0.0
$taskOrigin = 'powershell-script-entry'
$taskCmdTime = [TimeSpan]::Zero
$taskFromCmd = [bool]$env:SFX_CLI_START_TIME
if ($taskFromCmd -and [TimeSpan]::TryParse($env:SFX_CLI_START_TIME.Trim(), [ref]$taskCmdTime)) {
    $taskStartup = ($taskEntryWall.TimeOfDay - $taskCmdTime).TotalMilliseconds
    if ($taskStartup -lt 0) { $taskStartup += [TimeSpan]::FromDays(1).TotalMilliseconds }
    $taskOrigin = 'cmd-entry-clock-10ms'
}
$taskRecords = [Collections.Generic.List[string]]::new()
$taskTraceWriter = $null
$taskTracePath = $null
$taskTraceDirectory = $env:SFX_TIMING_DIRECTORY
$taskExit = 4
$taskNativeDuration = 0.0
$taskSelectionDuration = 0.0
$taskObservabilityUrl = $null
$taskObserving = $false
# Observation delivery is independent of pipe consumption: the collection loop
# only classifies records and enqueues them; a sender runspace owns serialization,
# batching and HTTP. The queue is bounded by event count and bytes with explicit
# overflow accounting. The defaults are documented in
# docs/evidence-asynchronous-launcher-observation-delivery.md and may be declared
# under `observability` in sfx.config.json.
$taskObservationBatchSize = 10
$taskObservationRequestTimeoutMs = 800
$taskObservationDrainDeadlineMs = 2000
$taskObservationQueueEvents = 512
$taskObservationQueueBytes = 1048576
$taskObservationQueue = $null
$taskObservationRunspace = $null
$taskObservationSender = $null
$taskObservationSenderHandle = $null
$taskObservationState = $null
# Trace persistence is opt-in: only an explicit --trace writes the timing
# NDJSON file. SIDEFX_OBSERVE and the developer config never create files.
$taskTrace = $rest.Contains('--trace')

# The sender owns network I/O on its own runspace thread. It drains a bounded
# FIFO queue, serializes each batch as the same JSON array the synchronous
# sender produced, and never runs on the pipe-consumption thread. A failed
# request is counted, never re-sent through the failing channel.
$taskObservationSenderScript = @'
param($queue, $url, $batchSize, $requestTimeoutMs, $state)
$batch = [Collections.Generic.List[object]]::new()
while ($true) {
    $item = $null
    if (-not $queue.TryTake([ref]$item, 50)) {
        if ($queue.IsCompleted -and $queue.Count -eq 0) { break }
        continue
    }
    $batch.Add($item)
    while ($batch.Count -lt $batchSize) {
        $more = $null
        if (-not $queue.TryTake([ref]$more, 0)) { break }
        $batch.Add($more)
    }
    $takenAt = [DateTime]::UtcNow
    $delay = 0.0
    foreach ($entry in $batch) { $delay += ($takenAt - [DateTime]$entry.at).TotalMilliseconds }
    $parts = [Collections.Generic.List[string]]::new()
    foreach ($entry in $batch) { $parts.Add([string]$entry.json) }
    $body = '[' + ($parts -join ',') + ']'
    $delivered = $false
    $failure = $null
    $started = [DateTime]::UtcNow
    $request = $null
    try {
        $request = [Net.HttpWebRequest]::Create($url)
        $request.Method = 'POST'
        $request.ContentType = 'application/json'
        $request.Timeout = $requestTimeoutMs
        $request.ReadWriteTimeout = $requestTimeoutMs
        [Threading.Monitor]::Enter($state)
        try { $state.currentRequest = $request } finally { [Threading.Monitor]::Exit($state) }
        $bytes = [Text.Encoding]::UTF8.GetBytes($body)
        $request.ContentLength = $bytes.Length
        $stream = $request.GetRequestStream()
        try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
        $response = $request.GetResponse()
        $response.Dispose()
        $delivered = $true
    } catch { $failure = $_.Exception.Message }
    [Threading.Monitor]::Enter($state)
    try { $state.currentRequest = $null } finally { [Threading.Monitor]::Exit($state) }
    $elapsed = ([DateTime]::UtcNow - $started).TotalMilliseconds
    [Threading.Monitor]::Enter($state)
    try {
        if ($delivered) {
            $state.delivered = [long]$state.delivered + $batch.Count
            $state.deliveryMs = [double]$state.deliveryMs + $elapsed
        } else {
            $state.failed = [long]$state.failed + $batch.Count
            $state.lastError = $failure
        }
        $state.queueDelayMs = [double]$state.queueDelayMs + $delay
        foreach ($entry in $batch) { $state.queuedBytes = [long]$state.queuedBytes - [long]$entry.bytes }
    } finally { [Threading.Monitor]::Exit($state) }
    $batch.Clear()
}
'@

function Read-ObservationBound($value, [int]$fallback, [int]$minimum, [int]$maximum, [string]$name) {
    if ($null -eq $value) { return $fallback }
    $parsed = 0
    if (-not [int]::TryParse([string]$value, [ref]$parsed) -or $parsed -lt $minimum -or $parsed -gt $maximum) {
        throw ('SFX_OBSERVABILITY_CONFIGURATION_INVALID: ' + $name)
    }
    return $parsed
}
function Start-ObservationDelivery {
    if ($null -ne $script:taskObservationQueue -or $null -eq $script:taskObservabilityUrl) { return }
    $script:taskObservationQueue = [Collections.Concurrent.BlockingCollection[object]]::new($taskObservationQueueEvents)
    $script:taskObservationState = [hashtable]::Synchronized(@{
        queuedBytes = [long]0; delivered = [long]0; failed = [long]0; dropped = [long]0
        queueDelayMs = [double]0; deliveryMs = [double]0; drainMs = [double]0
        drainTimedOut = $false; lastError = $null; currentRequest = $null
    })
    $taskRunspace = [Management.Automation.Runspaces.RunspaceFactory]::CreateRunspace(
        [Management.Automation.Runspaces.InitialSessionState]::CreateDefault())
    $taskRunspace.Open()
    $taskSender = [PowerShell]::Create()
    $taskSender.Runspace = $taskRunspace
    [void]$taskSender.AddScript($taskObservationSenderScript).
        AddArgument($script:taskObservationQueue).AddArgument($script:taskObservabilityUrl).
        AddArgument($taskObservationBatchSize).AddArgument($taskObservationRequestTimeoutMs).
        AddArgument($script:taskObservationState)
    $script:taskObservationRunspace = $taskRunspace
    $script:taskObservationSender = $taskSender
    $script:taskObservationSenderHandle = $taskSender.BeginInvoke()
}
function Add-ObservationRecord($record) {
    # Enqueue only: never a wait, never network I/O. The byte bound reserves
    # capacity before the bounded count queue admits the record; a refused
    # record is counted and reported at shutdown.
    if ($null -eq $script:taskObservationQueue -or $null -eq $record) { return }
    $taskJson = ConvertTo-Json -InputObject $record -Compress -Depth 12
    $taskBytes = [long][Text.Encoding]::UTF8.GetByteCount($taskJson)
    $taskAccepted = $false
    [Threading.Monitor]::Enter($script:taskObservationState)
    try {
        if (([long]$script:taskObservationState.queuedBytes + $taskBytes) -le [long]$taskObservationQueueBytes) {
            $script:taskObservationState.queuedBytes = [long]$script:taskObservationState.queuedBytes + $taskBytes
            $taskAccepted = $true
        } else {
            $script:taskObservationState.dropped = [long]$script:taskObservationState.dropped + 1
            $script:taskObservationState.lastError = 'queue byte bound'
        }
    } finally { [Threading.Monitor]::Exit($script:taskObservationState) }
    if (-not $taskAccepted) { return }
    $taskItem = [pscustomobject]@{ json = $taskJson; at = [DateTime]::UtcNow; bytes = $taskBytes }
    if (-not $script:taskObservationQueue.TryAdd($taskItem)) {
        [Threading.Monitor]::Enter($script:taskObservationState)
        try {
            $script:taskObservationState.queuedBytes = [long]$script:taskObservationState.queuedBytes - $taskBytes
            $script:taskObservationState.dropped = [long]$script:taskObservationState.dropped + 1
            $script:taskObservationState.lastError = 'queue event bound'
        } finally { [Threading.Monitor]::Exit($script:taskObservationState) }
    }
}
function Complete-ObservationDelivery {
    # Shutdown is one bounded drain deadline, not one request timeout per batch.
    # When the deadline expires the sender is stopped and the loss is recorded.
    if ($null -eq $script:taskObservationQueue) { return }
    try { $script:taskObservationQueue.CompleteAdding() } catch { }
    $taskDrained = $true
    $taskDeadlineExpired = $false
    $taskDrainWatch = [Diagnostics.Stopwatch]::StartNew()
    if ($null -ne $script:taskObservationSenderHandle) {
        try { $taskDrained = $script:taskObservationSenderHandle.AsyncWaitHandle.WaitOne($taskObservationDrainDeadlineMs) }
        catch { $taskDrained = $false }
        if (-not $taskDrained) {
            $taskDeadlineExpired = $true
            # Abort the in-flight exchange so a stalled collector cannot hold
            # shutdown open for one request timeout per batch.
            $taskAbortUntil = [DateTime]::UtcNow.AddMilliseconds(500)
            while (-not $script:taskObservationSenderHandle.IsCompleted -and [DateTime]::UtcNow -lt $taskAbortUntil) {
                $taskCurrentRequest = $null
                [Threading.Monitor]::Enter($script:taskObservationState)
                try { $taskCurrentRequest = $script:taskObservationState.currentRequest }
                finally { [Threading.Monitor]::Exit($script:taskObservationState) }
                if ($null -ne $taskCurrentRequest) {
                    try { $taskCurrentRequest.Abort() } catch { }
                }
                Start-Sleep -Milliseconds 25
            }
            if ($script:taskObservationSenderHandle.IsCompleted) { $taskDrained = $true }
        }
    }
    if ($null -ne $script:taskObservationState) {
        [Threading.Monitor]::Enter($script:taskObservationState)
        try {
            $script:taskObservationState.drainMs = $taskDrainWatch.Elapsed.TotalMilliseconds
            if ($taskDeadlineExpired) {
                $script:taskObservationState.drainTimedOut = $true
                $script:taskObservationState.lastError = 'shutdown drain deadline'
            }
        } finally { [Threading.Monitor]::Exit($script:taskObservationState) }
    }
    $taskSenderCompleted = $taskDrained -or
        ($null -ne $script:taskObservationSenderHandle -and $script:taskObservationSenderHandle.IsCompleted)
    if ($null -ne $script:taskObservationSender) {
        if ($taskSenderCompleted) { try { $script:taskObservationSender.Dispose() } catch { } }
        $script:taskObservationSender = $null
    }
    if ($null -ne $script:taskObservationRunspace) {
        if ($taskSenderCompleted) {
            try { $script:taskObservationRunspace.Close() } catch { }
            try { $script:taskObservationRunspace.Dispose() } catch { }
        }
        $script:taskObservationRunspace = $null
    }
}
function Write-ObservationDeliveryReceipt {
    # Incomplete delivery is reported through an independent bounded diagnostic
    # (stderr) and the opt-in trace file; it is never sent through the failing
    # channel and never rewrites the capability outcome or exit code.
    if ($null -eq $script:taskObservationState) { return }
    $taskDelivered = [long]0; $taskFailed = [long]0; $taskDropped = [long]0
    $taskDrainTimedOut = $false
    $taskQueueDelay = [double]0; $taskDeliveryTime = [double]0; $taskDrainTime = [double]0
    $taskLastError = $null
    [Threading.Monitor]::Enter($script:taskObservationState)
    try {
        $taskDelivered = [long]$script:taskObservationState.delivered
        $taskFailed = [long]$script:taskObservationState.failed
        $taskDropped = [long]$script:taskObservationState.dropped
        $taskDrainTimedOut = [bool]$script:taskObservationState.drainTimedOut
        $taskQueueDelay = [double]$script:taskObservationState.queueDelayMs
        $taskDeliveryTime = [double]$script:taskObservationState.deliveryMs
        $taskDrainTime = [double]$script:taskObservationState.drainMs
        $taskLastError = $script:taskObservationState.lastError
    } finally { [Threading.Monitor]::Exit($script:taskObservationState) }
    if ($taskDelivered + $taskFailed + $taskDropped -eq 0) { return }
    $taskBoundedError = $null
    if ($null -ne $taskLastError) {
        $taskBoundedError = [string]$taskLastError
        if ($taskBoundedError.Length -gt 256) { $taskBoundedError = $taskBoundedError.Substring(0, 256) }
    }
    $taskReceipt = [ordered]@{
        observationType = 'observation-transport.v1'; clockDomain = 'launcher-observation'
        delivered = $taskDelivered; failed = $taskFailed; dropped = $taskDropped
        queueDelayMs = [Math]::Round($taskQueueDelay, 3); deliveryMs = [Math]::Round($taskDeliveryTime, 3)
        drainMs = [Math]::Round($taskDrainTime, 3); drainTimedOut = $taskDrainTimedOut
        lastError = $taskBoundedError
    }
    if ($null -ne $script:taskTraceWriter) {
        try { $script:taskTraceWriter.WriteLine((ConvertTo-Json -InputObject $taskReceipt -Compress)) } catch { }
    }
    if ($taskDropped -gt 0 -or $taskFailed -gt 0 -or $taskDrainTimedOut) {
        [Console]::Error.WriteLine('SFX_OBSERVATION_DELIVERY_INCOMPLETE: ' + (ConvertTo-Json -InputObject $taskReceipt -Compress))
    }
}

function Save-Timing([string]$line) {
    $taskRecords.Add($line)
    if ($null -ne $script:taskTraceWriter) {
        try { $script:taskTraceWriter.WriteLine($line) }
        catch {
            [Console]::Error.WriteLine('SFX_TIMING_SINK_UNAVAILABLE: ' + $_.Exception.Message)
            $script:taskTraceWriter.Dispose(); $script:taskTraceWriter = $null; $script:taskTracePath = $null
        }
    }
}
function Open-TimingFile {
    try {
        if (-not $script:taskTraceDirectory) { $script:taskTraceDirectory = Join-Path $env:LOCALAPPDATA 'sfx/observations' }
        $taskDirectory = $script:taskTraceDirectory
        if (-not [IO.Path]::IsPathRooted($taskDirectory)) { $taskDirectory = Join-Path (Get-Location) $taskDirectory }
        $taskDirectory = [IO.Path]::GetFullPath($taskDirectory)
        [IO.Directory]::CreateDirectory($taskDirectory) | Out-Null
        $script:taskTracePath = Join-Path $taskDirectory ('command-' + [Guid]::NewGuid().ToString('N') + '.ndjson')
        $script:taskTraceWriter = [IO.StreamWriter]::new($script:taskTracePath, $false, [Text.UTF8Encoding]::new($false))
        $script:taskTraceWriter.AutoFlush = $true
        foreach ($line in $taskRecords) { $script:taskTraceWriter.WriteLine($line) }
    } catch {
        [Console]::Error.WriteLine('SFX_TIMING_SINK_UNAVAILABLE: ' + $_.Exception.Message)
        $script:taskTraceWriter = $null; $script:taskTracePath = $null
    }
}
function Add-ObservationPayload($payload) {
    # Evidence, testimony and timing share one observation channel: the declared
    # sink. Nothing here is ever written to the operator surface. This is an
    # enqueue, not a delivery: the independent sender owns the HTTP exchange.
    if ($null -eq $script:taskObservabilityUrl -or $null -eq $payload) { return }
    Add-ObservationRecord ([pscustomobject]@{ kind = 'observation'; payload = $payload })
}
function Write-Timing($spanId, $parent, $phase, $status, $start, $duration, $self) {
    $taskRecord = [ordered]@{
        observationType = 'command-timing.v1'; clockDomain = 'launcher'; processId = $PID
        spanId = $spanId; parentSpanId = $parent; phase = $phase; status = $status
        clockOrigin = $taskOrigin; startedMilliseconds = [Math]::Round($start, 3)
        elapsedMilliseconds = [Math]::Round($taskStartup + $taskClock.Elapsed.TotalMilliseconds, 3)
        durationMilliseconds = [Math]::Round($duration, 3); selfMilliseconds = [Math]::Round($self, 3)
    }
    $line = ConvertTo-Json -InputObject $taskRecord -Compress
    Save-Timing $line
    Add-ObservationPayload ($line | ConvertFrom-Json)
}
function Quote-NativeArgument([AllowEmptyString()][string]$value) {
    # Windows CRT quoting; no shell evaluates the resulting command line.
    $escaped = [regex]::Replace($value, '(\\*)"', '$1$1\"')
    '"' + [regex]::Replace($escaped, '(\\+)$', '$1$1') + '"'
}
Write-Timing 'launcher' $null 'launcher-command' 'started' 0 0 0
Write-Timing 'startup' 'launcher' 'shell-startup' 'completed' 0 $taskStartup $taskStartup
try {
    $taskConfigPath = Join-Path (Get-Location) 'sfx.config.json'
    $taskConfigStart = $taskStartup + $taskClock.Elapsed.TotalMilliseconds
    Write-Timing 'selection' 'launcher' 'delivery-selection' 'started' $taskConfigStart 0 0
    try {
        if (-not (Test-Path -LiteralPath $taskConfigPath)) { throw 'SFX_CONFIG_NOT_FOUND: Run sfx from an estate containing sfx.config.json.' }
        $taskConfig = Get-Content -LiteralPath $taskConfigPath -Raw | ConvertFrom-Json
        $taskDelivery = $taskConfig.deliveries.'database-memory'
        if (-not $taskDelivery.command -or -not $taskDelivery.cwd) { throw 'SFX_DELIVERY_NOT_CONFIGURED' }
        if (-not $taskTraceDirectory) { $taskTraceDirectory = $taskConfig.cli.timing.directory }
        if ($taskTrace) { Open-TimingFile }
        # Declared developer mode: compact-only. The section binds serialization,
        # never evidence; evidence has no CLI path.
        $taskDeveloperCompact = $true
        $taskDeveloper = $taskConfig.developer
        if ($null -ne $taskDeveloper -and $taskDeveloper.compactOutput -eq $false) { $taskDeveloperCompact = $false }
        $taskObservability = $taskConfig.observability
        if ($null -ne $taskObservability -and $taskObservability.enabled -eq $true -and $taskObservability.url) {
            $taskObservabilityUrl = [string]$taskObservability.url
            $taskObservationBatchSize = Read-ObservationBound $taskObservability.batchSize 10 1 1000 'batchSize'
            $taskObservationRequestTimeoutMs = Read-ObservationBound $taskObservability.requestTimeoutMs 800 1 60000 'requestTimeoutMs'
            $taskObservationDrainDeadlineMs = Read-ObservationBound $taskObservability.drainDeadlineMs 2000 1 60000 'drainDeadlineMs'
            $taskObservationQueueEvents = Read-ObservationBound $taskObservability.queueEvents 512 1 100000 'queueEvents'
            $taskObservationQueueBytes = Read-ObservationBound $taskObservability.queueBytes 1048576 64 1073741824 'queueBytes'
            Start-ObservationDelivery
            # Launcher timing recorded before the sink was known joins the
            # observation channel now.
            foreach ($taskPrior in $taskRecords) {
                try { Add-ObservationPayload ($taskPrior | ConvertFrom-Json) } catch { }
            }
        }
        $taskObserving = $rest.Count -ge 2 -and $rest[0] -eq 'capability' -and $rest[1] -eq 'observe'
        $taskEntryArgs = @($taskDelivery.args | Where-Object { $_ -ne '--stdin-envelope' })
        if ($taskEntryArgs.Count -eq 0) { $taskEntryArgs = @('--config', 'kernel-host.json') }
        $taskQuoteMode = $env:SFX_CMD_INPUT_QUOTES
        if (-not $taskQuoteMode) { $taskQuoteMode = $taskConfig.cli.input.cmdSingleQuotes }
        if (-not $taskQuoteMode) { $taskQuoteMode = 'unwrap' }
        if ($taskQuoteMode -notin @('unwrap', 'literal')) { throw 'SFX_CMD_INPUT_QUOTES_INVALID: use unwrap or literal.' }
        if ($taskFromCmd -and $taskQuoteMode -eq 'unwrap') {
            for ($i = 1; $i -lt $rest.Count; $i++) {
                # Only the textual --input carrier has this compatibility rule.
                # File and stdin contents are read later and remain exact.
                if ($rest[$i - 1] -eq '--input' -and $rest[$i].Length -ge 2 -and $rest[$i].StartsWith("'") -and $rest[$i].EndsWith("'")) {
                    $rest[$i] = $rest[$i].Substring(1, $rest[$i].Length - 2)
                }
            }
        }
        $taskStart = [Diagnostics.ProcessStartInfo]::new()
        $taskStart.FileName = $taskDelivery.command
        $taskStart.WorkingDirectory = $taskDelivery.cwd
        $taskStart.UseShellExecute = $false
        $taskStart.CreateNoWindow = $true
        $taskStart.RedirectStandardError = $true
        $taskStart.StandardErrorEncoding = [Text.UTF8Encoding]::new($false)
        # The delivered result is the command's output: it travels the success
        # stream so a caller can pipe, redirect, hash and diff it. Inheriting
        # stdout writes past PowerShell to the console device, which leaves
        # `sfx ... > file` empty.
        $taskStart.RedirectStandardOutput = $true
        $taskStart.StandardOutputEncoding = [Text.UTF8Encoding]::new($false)
        $taskStart.Arguments = (($taskEntryArgs + @($rest)) | ForEach-Object { Quote-NativeArgument $_ }) -join ' '
        $taskStart.EnvironmentVariables.Remove('SFX_CLI_START_TIME')
        # Timing capture is explicit: an explicit --trace or an enabled
        # observability sink requires the kernel's timing testimony. Machine
        # presentation alone never authorizes it.
        if ($taskTrace -or $null -ne $taskObservabilityUrl) { $taskStart.EnvironmentVariables['SFX_TIMING_CAPTURE'] = '1' }
        $taskStart.EnvironmentVariables['SFX_DEVELOPER_COMPACT'] = $(if ($taskDeveloperCompact) { '1' } else { '0' })
        if ($taskObserving -and $null -ne $taskObservabilityUrl -and -not $env:SIDEFX_OBSERVE) {
            $taskStart.EnvironmentVariables['SIDEFX_OBSERVE'] = '1'
        }
        if (-not $env:SFX_OUTPUT_PROFILE -and $taskConfig.cli.output.profile) { $taskStart.EnvironmentVariables['SFX_OUTPUT_PROFILE'] = $taskConfig.cli.output.profile }
    } finally {
        $taskSelectionDuration = $taskStartup + $taskClock.Elapsed.TotalMilliseconds - $taskConfigStart
        Write-Timing 'selection' 'launcher' 'delivery-selection' 'ended' $taskConfigStart $taskSelectionDuration $taskSelectionDuration
    }
    $taskNativeStart = $taskStartup + $taskClock.Elapsed.TotalMilliseconds
    Write-Timing 'native' 'launcher' 'native-process' 'started' $taskNativeStart 0 0
    try {
        $taskProcess = [Diagnostics.Process]::Start($taskStart)
        try {
            if ($null -ne $taskObservabilityUrl) {
                Add-ObservationRecord ([pscustomobject]@{
                        kind = 'run-start'; at = [DateTime]::UtcNow.ToString('o')
                        processId = $PID; nativeProcessId = $taskProcess.Id
                    })
            }
            # Both pipes are redirected, so neither may be read synchronously
            # while the other fills. Each completed asynchronous read decides
            # what happens next on this thread: stdout lines travel the success
            # stream so the result stays pipeable, stderr observation and timing
            # events stream to the declared sink, and only native diagnostics are
            # retained for the error surface.
            $taskErrorLines = [Collections.Generic.List[string]]::new()
            $taskOutRead = $taskProcess.StandardOutput.ReadLineAsync()
            $taskErrRead = $taskProcess.StandardError.ReadLineAsync()
            while ($null -ne $taskOutRead -or $null -ne $taskErrRead) {
                $taskWait = @()
                if ($null -ne $taskOutRead) { $taskWait += $taskOutRead }
                if ($null -ne $taskErrRead) { $taskWait += $taskErrRead }
                $taskReady = [Threading.Tasks.Task]::WaitAny([Threading.Tasks.Task[]]$taskWait, 250)
                if ($taskReady -lt 0) {
                    continue
                }
                if ($taskWait[$taskReady] -eq $taskErrRead) {
                    $errLine = $taskErrRead.GetAwaiter().GetResult()
                    if ($null -eq $errLine) { $taskErrRead = $null; continue }
                    $taskErrRead = $taskProcess.StandardError.ReadLineAsync()
                    if ($errLine.StartsWith('SFX_OBSERVATION ')) {
                        try { Add-ObservationPayload ($errLine.Substring(16) | ConvertFrom-Json) } catch { }
                    }
                    elseif ($errLine.StartsWith('SFX_TIMING ')) {
                        try {
                            $taskTiming = $errLine.Substring(11) | ConvertFrom-Json
                            Save-Timing $errLine.Substring(11)
                            Add-ObservationPayload $taskTiming
                        } catch { }
                    }
                    else { $taskErrorLines.Add($errLine) }
                } else {
                    $outLine = $taskOutRead.GetAwaiter().GetResult()
                    if ($null -eq $outLine) { $taskOutRead = $null; continue }
                    Write-Output $outLine
                    $taskOutRead = $taskProcess.StandardOutput.ReadLineAsync()
                }
            }
            $taskProcess.WaitForExit()
            $taskExit = $taskProcess.ExitCode
            # Only native diagnostics reach the operator error surface; the
            # declared scenario output is the whole stdout.
            foreach ($line in $taskErrorLines) {
                if ($line.Length -eq 0) { continue }
                [Console]::Error.WriteLine($line)
            }
        } finally { $taskProcess.Dispose() }
    } finally {
        $taskNativeDuration = $taskStartup + $taskClock.Elapsed.TotalMilliseconds - $taskNativeStart
        Write-Timing 'native' 'launcher' 'native-process' 'ended' $taskNativeStart $taskNativeDuration $taskNativeDuration
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    $taskExit = 4
} finally {
    if ($taskTrace -and $null -eq $taskTraceWriter) { Open-TimingFile }
    $taskTotal = $taskStartup + $taskClock.Elapsed.TotalMilliseconds
    $taskSelf = [Math]::Max([double]0, $taskTotal - $taskStartup - $taskSelectionDuration - $taskNativeDuration)
    $taskStatus = if ($taskExit -eq 0) { 'completed' } else { 'failed' }
    Write-Timing 'launcher' $null 'launcher-command' $taskStatus 0 $taskTotal $taskSelf
    # The run boundary closes after every queued observation: run-end travels
    # the same FIFO queue, so it cannot overtake earlier records.
    if ($null -ne $taskObservabilityUrl) {
        Add-ObservationRecord ([pscustomobject]@{
                kind = 'run-end'; at = [DateTime]::UtcNow.ToString('o')
                processId = $PID; exitCode = $taskExit
            })
    }
    Complete-ObservationDelivery
    Write-ObservationDeliveryReceipt
    if ($null -ne $taskTraceWriter) { $taskTraceWriter.Dispose() }
}
exit $taskExit
