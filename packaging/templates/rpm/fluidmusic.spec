# RPM spec for Fedora COPR and the openSUSE Build Service. It repackages the official .rpm
# (built and signed by the release workflow) so the repositories deliver the same program.
Name:           fluidmusic
Version:        {{VERSION}}
Release:        1%{?dist}
Summary:        Your music, on your terms
License:        Apache-2.0
URL:            https://github.com/Lin8x/FluidMusic
Source0:        https://github.com/Lin8x/FluidMusic/releases/download/v%{version}/FluidMusic-Linux-x86_64.rpm
Source1:        https://github.com/Lin8x/FluidMusic/releases/download/v%{version}/FluidMusic-Linux-aarch64.rpm
ExclusiveArch:  x86_64 aarch64
BuildRequires:  cpio
# Library dependencies (WebKitGTK 4.1, GTK 3) are found automatically from the program.
# WebKitGTK plays sound through GStreamer and closes the app's page without these plugins.
Requires:       gstreamer1-plugins-base
Requires:       gstreamer1-plugins-good
Recommends:     gstreamer1-libav
Provides:       fluid-music = %{version}-%{release}
Obsoletes:      fluid-music < %{version}-%{release}

%description
A free, local-first music player for the music you own, served from your own computer or
server. Profiles with PIN or password locks and decoy mode, end-to-end encrypted sync and
backups, and Play on between your devices. No account, no ads, no tracking.

%prep
%ifarch x86_64
rpm2cpio %{SOURCE0} | cpio -idm
%else
rpm2cpio %{SOURCE1} | cpio -idm
%endif

%install
cp -a usr %{buildroot}/

%files
/usr/bin/fluidmusic
/usr/lib/FluidMusic
/usr/share/applications/FluidMusic.desktop
/usr/share/icons/hicolor/*/apps/fluidmusic.png

%changelog
* Sun Dec 06 2026 FluidMusic contributors - {{VERSION}}-1
- See https://github.com/Lin8x/FluidMusic/blob/main/CHANGELOG.md
