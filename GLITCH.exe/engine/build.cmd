@echo off
rem Builds GlitchLive.exe with the C# compiler that is part of Windows. Nothing is downloaded.
setlocal
cd /d "%~dp0"
set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%CSC%" (echo The .NET Framework 4 compiler was not found. & exit /b 1)
"%CSC%" /nologo /optimize+ /target:winexe /out:GlitchLive.exe /r:System.Web.Extensions.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.IO.Compression.dll GlitchLive.cs Scheme.cs
if errorlevel 1 exit /b 1
echo Built GlitchLive.exe
