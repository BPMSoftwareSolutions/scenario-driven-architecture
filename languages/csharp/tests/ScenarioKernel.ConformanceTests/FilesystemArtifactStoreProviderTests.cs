using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;

namespace ScenarioKernel.ConformanceTests;

public sealed class FilesystemArtifactStoreProviderTests
{
    private static JsonObject Configuration() => new()
    {
        ["contentPath"] = "/content",
        ["targetPath"] = "/reference",
        ["directory"] = "artifacts",
        ["logicalName"] = "output.txt"
    };

    private static JsonObject Input() => new()
    {
        ["content"] = "hello",
        ["reference"] = new JsonObject()
    };

    [Fact]
    public void StoreArtifact_materializes_and_binds_a_reference()
    {
        var root = Directory.CreateTempSubdirectory().FullName;
        try
        {
            var result = FilesystemArtifactStoreProvider.StoreArtifact(
                Configuration(), Input(), new JsonObject { ["rootExecutionId"] = "execution:1" }, Path.Combine(root, "host.mjs"))!.AsObject();
            var reference = result["reference"]!.AsObject();
            var expected = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("hello"))).ToLowerInvariant();

            Assert.Equal(expected, reference["sha256"]!.GetValue<string>());
            Assert.Equal("sha256:" + expected, reference["byteSha256"]!.GetValue<string>());
            Assert.Equal(5, reference["byteLength"]!.GetValue<int>());
            Assert.Equal("execution:1", reference["rootExecutionId"]!.GetValue<string>());
            Assert.Equal("hello", File.ReadAllText(reference["path"]!.GetValue<string>()));
            Assert.Equal(
                Path.Combine(root, "artifacts", "output.txt"),
                Path.GetFullPath(reference["path"]!.GetValue<string>()));
        }
        finally
        {
            Directory.Delete(root, true);
        }
    }

    [Fact]
    public void StoreArtifact_rejects_a_directory_escape()
    {
        var root = Directory.CreateTempSubdirectory().FullName;
        try
        {
            var configuration = Configuration();
            configuration["directory"] = "../escape";
            var error = Assert.Throws<InvalidOperationException>(() =>
                FilesystemArtifactStoreProvider.StoreArtifact(configuration, Input(), new JsonObject(), Path.Combine(root, "host.mjs")));
            Assert.Equal("MISSING_SDA_PLATFORM_CAPABILITY: artifact directory escapes the projected workspace.", error.Message);
        }
        finally
        {
            Directory.Delete(root, true);
        }
    }

    [Fact]
    public void StoreArtifact_rejects_an_existing_destination()
    {
        var root = Directory.CreateTempSubdirectory().FullName;
        try
        {
            var configuration = Configuration();
            configuration["existingDestinationPolicy"] = "reject";
            var binding = Path.Combine(root, "host.mjs");
            FilesystemArtifactStoreProvider.StoreArtifact(configuration, Input(), new JsonObject(), binding);
            var error = Assert.Throws<InvalidOperationException>(() =>
                FilesystemArtifactStoreProvider.StoreArtifact(configuration, Input(), new JsonObject(), binding));
            Assert.Equal("ARTIFACT_DESTINATION_EXISTS", error.Message);
        }
        finally
        {
            Directory.Delete(root, true);
        }
    }
}
