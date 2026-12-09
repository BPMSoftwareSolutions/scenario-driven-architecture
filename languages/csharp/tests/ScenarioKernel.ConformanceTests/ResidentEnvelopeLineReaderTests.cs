using System.Text;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The resident line reader never asks its input for more once it holds a
/// line's LF. Its host writes the next line only after the answer, so a read
/// past the LF waits forever with the whole line already read. A block-filling
/// read of the console's StreamReader did exactly that when multi-byte UTF-8
/// characters left the line's last block decoded past the caller's buffer: a
/// line of 7 x 65536 + 2630 bytes holding three of them hung the staging host
/// on 2026-12-09, as did one at 6 x 65536 + 100 holding one.
/// </summary>
public sealed class ResidentEnvelopeLineReaderTests
{
    /// <summary>
    /// A pipe whose writer has sent what it holds: each read answers at most
    /// one block of what is left, and a read once it is all taken fails rather
    /// than blocks, because the host would send nothing until it is answered.
    /// </summary>
    private sealed class HeldPipe(byte[] written, int block) : Stream
    {
        private int position;
        public int ReadsPastTheEnd { get; private set; }

        public override int Read(byte[] buffer, int offset, int count)
        {
            if (position >= written.Length)
            {
                ReadsPastTheEnd++;
                throw new InvalidOperationException("READ_PAST_THE_WRITTEN_LINE");
            }
            var n = Math.Min(Math.Min(count, block), written.Length - position);
            Array.Copy(written, position, buffer, offset, n);
            position += n;
            return n;
        }

        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => position; set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    // One envelope line of exactly `total` bytes, LF included, with `multibyte`
    // three-byte characters near its start and ASCII after them.
    private static byte[] Line(int total, int multibyte)
    {
        var head = "{\"raw\":\"" + new string('…', multibyte);
        var used = Encoding.UTF8.GetByteCount(head) + 2 + 1;
        return Encoding.UTF8.GetBytes(head + new string('a', total - used) + "\"}\n");
    }

    public static TheoryData<int, int> HangingLines => new()
    {
        { 7 * 65536 + 2630, 3 },
        { 6 * 65536 + 100, 1 },
        { 6 * 65536 + 4000, 3 },
        { 65536 + 1000, 2 },
    };

    [Theory]
    [MemberData(nameof(HangingLines))]
    public void A_line_is_answered_from_the_kernel_s_standard_input_without_reading_past_its_end(int total, int multibyte)
    {
        var line = Line(total, multibyte);
        var pipe = new HeldPipe(line, 4096);

        var read = new EnvelopeLineReader(pipe).ReadLine(ResidentDelivery.MaximumEnvelopeLineBytes);

        Assert.Equal(Encoding.UTF8.GetString(line, 0, line.Length - 1), read);
        Assert.Equal(0, pipe.ReadsPastTheEnd);
    }

    [Theory]
    [MemberData(nameof(HangingLines))]
    public void A_line_is_answered_from_a_console_shaped_reader_without_reading_past_its_end(int total, int multibyte)
    {
        // The console's reader over a redirected input: UTF-8, no BOM detection, 4096-byte blocks.
        var line = Line(total, multibyte);
        var pipe = new HeldPipe(line, 4096);
        using var console = new StreamReader(pipe, new UTF8Encoding(false), false, 4096);

        var read = new EnvelopeLineReader(console).ReadLine(ResidentDelivery.MaximumEnvelopeLineBytes);

        Assert.Equal(Encoding.UTF8.GetString(line, 0, line.Length - 1), read);
        Assert.Equal(0, pipe.ReadsPastTheEnd);
    }

    [Fact]
    public void Lines_after_the_first_keep_their_bytes_and_a_carriage_return_and_bom_are_dropped()
    {
        var written = Encoding.UTF8.GetBytes("﻿{\"a\":\"·\"}\r\n{\"b\":2}\n{\"c\":3}");
        var reader = new EnvelopeLineReader(new MemoryStream(written));

        Assert.Equal("{\"a\":\"·\"}", reader.ReadLine(null));
        Assert.Equal("{\"b\":2}", reader.ReadLine(null));
        Assert.Equal("{\"c\":3}", reader.ReadLine(null));
        Assert.Null(reader.ReadLine(null));
    }

    [Fact]
    public void A_line_over_the_declared_bound_is_too_large_and_a_null_bound_bounds_none()
    {
        var line = Line(ResidentDelivery.MaximumEnvelopeLineBytes + 4096, 2);

        var refused = Assert.Throws<KernelEntry.CarrierError>(() =>
            new EnvelopeLineReader(new MemoryStream(line)).ReadLine(ResidentDelivery.MaximumEnvelopeLineBytes));
        Assert.Equal("INPUT_TOO_LARGE", refused.Code);
        Assert.Equal("INPUT_TOO_LARGE", Assert.Throws<KernelEntry.CarrierError>(() =>
            new EnvelopeLineReader(new StringReader(Encoding.UTF8.GetString(line))).ReadLine(100)).Code);

        Assert.Equal(line.Length - 1, Encoding.UTF8.GetByteCount(new EnvelopeLineReader(new MemoryStream(line)).ReadLine(null)!));
        Assert.Equal(line.Length - 1, Encoding.UTF8.GetByteCount(
            new EnvelopeLineReader(new StringReader(Encoding.UTF8.GetString(line))).ReadLine(null)!));
    }

    [Fact]
    public void The_line_bound_is_host_configuration_and_may_be_declared_none()
    {
        var directory = Path.Combine(Path.GetTempPath(), "sda-resident-line-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        try
        {
            KernelBootConfiguration Read(string resident)
            {
                var file = Path.Combine(directory, Guid.NewGuid().ToString("N") + ".json");
                File.WriteAllText(file, "{\"configurationType\":\"sfx-database-memory-runtime.v1\"" + resident + "}");
                return RuntimeConfiguration.ReadRuntimeConfiguration(file);
            }
            Assert.Null(Read("").Resident);
            Assert.Equal(ResidentDelivery.MaximumEnvelopeLineBytes,
                Read(",\"resident\":{\"concurrentEnvelopes\":2}").Resident!.MaximumEnvelopeLineBytes);
            Assert.Equal(16777216, Read(",\"resident\":{\"maximumEnvelopeLineBytes\":16777216}").Resident!.MaximumEnvelopeLineBytes);
            Assert.Null(Read(",\"resident\":{\"maximumEnvelopeLineBytes\":null}").Resident!.MaximumEnvelopeLineBytes);
            foreach (var refused in new[] { "{\"maximumEnvelopeLineBytes\":0}", "{\"maximumEnvelopeLineBytes\":\"8\"}",
                         "{\"maximumEnvelopeLineBytes\":1.5}" })
                Assert.Equal("RUNTIME_CONFIGURATION_REJECTED",
                    Assert.Throws<InvalidOperationException>(() => Read(",\"resident\":" + refused)).Message);
        }
        finally { Directory.Delete(directory, true); }
    }
}
