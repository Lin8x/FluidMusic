$ErrorActionPreference = 'Stop'
Install-ChocolateyPackage -PackageName 'fluidmusic' -FileType 'msi' `
  -Url64bit 'https://github.com/Lin8x/FluidMusic/releases/download/v{{VERSION}}/FluidMusic-Windows-x64.msi' `
  -Checksum64 '{{SHA256:FluidMusic-Windows-x64.msi}}' -ChecksumType64 'sha256' `
  -SilentArgs '/quiet /norestart' -ValidExitCodes @(0, 3010)
