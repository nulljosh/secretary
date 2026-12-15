#!/bin/sh
# Build Secretary.app (universal). "install" also puts it in ~/Applications and sets its key.
set -eu
cd "$(dirname "$0")"
app=build/Secretary.app
rm -rf build && mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" build/AppIcon.iconset
for arch in arm64 x86_64; do
  xcrun swiftc -O -swift-version 5 -parse-as-library -target $arch-apple-macos13.0 Secretary/*.swift -o build/$arch
done
lipo -create build/arm64 build/x86_64 -output "$app/Contents/MacOS/Secretary"
for s in 16 32 128 256 512; do
  sips -z $s $s ../brand/icon-1024.png --out build/AppIcon.iconset/icon_${s}x$s.png >/dev/null
  sips -z $((s * 2)) $((s * 2)) ../brand/icon-1024.png --out build/AppIcon.iconset/icon_${s}x$s@2x.png >/dev/null
done
iconutil -c icns build/AppIcon.iconset -o "$app/Contents/Resources/AppIcon.icns"
cp Info.plist "$app/Contents/"
codesign --force --sign - "$app"
[ "${1:-}" = install ] || exit 0
# The app's key is derived from this Mac's trigger key: it can watch calls, not place them (src/live.ts).
mkdir -p ~/.config/secretary
(umask 077; python3 -c 'import hmac,sys; print(hmac.new(open(sys.argv[1]).read().strip().encode(), b"live", "sha256").hexdigest()[:16])' ../.trigger_secret.local > ~/.config/secretary/live-key)
mkdir -p ~/Applications && rm -rf ~/Applications/Secretary.app && cp -R "$app" ~/Applications/
echo "Installed ~/Applications/Secretary.app"
