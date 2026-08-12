# C++ WinUI 3 presentation provider

This project is the Windows-native C++/WinRT embodiment of `sda-ui-presentation-ir.v2`.
Its XAML files contain only the native application host. Consumer structure, text,
control realization, emphasis, availability, accessibility, tokens, and region order
are read from the normalized presentation IR at runtime.

Set `SDA_UI_PRESENTATION_IR` to an absolute IR path before launching the executable.
The generic capability projection is available at:

```text
examples/generic-capability/projected/ui-parity/presentation-ir.json
```

Build the unpackaged x64 application with MSBuild:

```powershell
msbuild SdaCppWinUI3.vcxproj /restore /p:Configuration=Debug /p:Platform=x64
```
