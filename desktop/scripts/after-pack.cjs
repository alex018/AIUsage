// electron-builder normally needs Wine (on a Mac) to put the icon and name into AIUsage.exe. resedit does it in
// plain JavaScript instead, so the Windows build can be made on any computer.
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "win32") return;
  const ResEdit = await import("resedit");
  const name = context.packager.appInfo.productFilename;
  const version = context.packager.appInfo.version;
  const file = join(context.appOutDir, `${name}.exe`);
  const exe = ResEdit.NtExecutable.from(readFileSync(file), { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(exe);
  const icon = ResEdit.Data.IconFile.from(readFileSync(join(context.packager.projectDir, "build", "icon.ico")));
  const group = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)[0];
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, icon.icons.map(item => item.data));
  const info = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
  const [major, minor, patch] = version.split(".").map(Number);
  info.setFileVersion(major, minor, patch, 0);
  info.setProductVersion(major, minor, patch, 0);
  for (const lang of info.getAllLanguagesForStringValues()) {
    info.setStringValues(lang, {
      ProductName: "AIUsage", FileDescription: "AIUsage", InternalName: name, OriginalFilename: `${name}.exe`,
      CompanyName: "AIUsage", LegalCopyright: "MIT License", FileVersion: version, ProductVersion: version,
    });
  }
  info.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  writeFileSync(file, Buffer.from(exe.generate()));
  console.log(`  • set icon and version ${version} in ${name}.exe`);
};
