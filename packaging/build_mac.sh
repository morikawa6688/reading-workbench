#!/bin/zsh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VENV="${ROOT}/.build-venv"
ARCH="$(uname -m)"
APP_NAME="ReadingWorkbench"
BUILD_DIR="${ROOT}/build/mac"
DIST_DIR="${ROOT}/dist/mac"
RELEASE_DIR="${ROOT}/dist-release"
APP_BUNDLE="${DIST_DIR}/${APP_NAME}.app"
ZIP_OUT="${RELEASE_DIR}/${APP_NAME}-macOS-${ARCH}.zip"

rm -rf "${BUILD_DIR}" "${DIST_DIR}"
mkdir -p "${BUILD_DIR}" "${DIST_DIR}" "${RELEASE_DIR}"

echo "[1/5] Generating AppIcon.icns from book.ico..."
"${VENV}/bin/python" "${ROOT}/packaging/make_icns.py" "${ROOT}/book.ico" "${BUILD_DIR}/AppIcon.icns"

echo "[2/5] Building rw-server with PyInstaller..."
"${VENV}/bin/pyinstaller" \
  --noconfirm \
  --clean \
  --onedir \
  --name rw-server \
  --distpath "${BUILD_DIR}/pyinstaller-dist" \
  --workpath "${BUILD_DIR}/pyinstaller-work" \
  --specpath "${BUILD_DIR}" \
  --add-data "${ROOT}/index.html:." \
  --add-data "${ROOT}/styles.css:." \
  --add-data "${ROOT}/book.ico:." \
  --add-data "${ROOT}/js:js" \
  --add-data "${ROOT}/vendor:vendor" \
  "${ROOT}/server.py"

echo "[3/5] Assembling ${APP_NAME}.app bundle..."
mkdir -p "${APP_BUNDLE}/Contents/MacOS" "${APP_BUNDLE}/Contents/Resources"
cp "${BUILD_DIR}/AppIcon.icns" "${APP_BUNDLE}/Contents/Resources/AppIcon.icns"
cp -R "${BUILD_DIR}/pyinstaller-dist/rw-server" "${APP_BUNDLE}/Contents/Resources/rw-server"

swiftc -O \
  -target "${ARCH}-apple-macosx11.0" \
  -framework AppKit \
  -framework Foundation \
  "${ROOT}/packaging/macos_launcher.swift" \
  -o "${APP_BUNDLE}/Contents/MacOS/${APP_NAME}"

cat > "${APP_BUNDLE}/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>Reading Workbench</string>
  <key>CFBundleDisplayName</key>
  <string>Reading Workbench</string>
  <key>CFBundleIdentifier</key>
  <string>com.morikawa6688.reading-workbench</string>
  <key>CFBundleVersion</key>
  <string>1.0.0</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleExecutable</key>
  <string>${APP_NAME}</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>LSMinimumSystemVersion</key>
  <string>11.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
EOF

echo "[4/5] Ad-hoc signing ${APP_NAME}.app..."
codesign --force --deep --sign - "${APP_BUNDLE}"

echo "[5/5] Creating ${ZIP_OUT}..."
rm -f "${ZIP_OUT}"
(cd "${DIST_DIR}" && ditto -c -k --sequesterRsrc --keepParent "${APP_NAME}.app" "${ZIP_OUT}")

ls -lh "${ZIP_OUT}"
echo "Done: ${ZIP_OUT}"
