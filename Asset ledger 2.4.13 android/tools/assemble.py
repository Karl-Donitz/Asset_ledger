"""Compile, link, package and sign the standalone Android app without Gradle.

Use Gradle instead if adding native dependencies or code generation.
Needs JDK and Android SDK Build Tools 35.0.0.
"""
import argparse
import os
import re
import struct
import subprocess
import tempfile
import zipfile
from pathlib import Path
from xml.etree import ElementTree

project = Path(__file__).resolve().parents[1]
src = project / "app/src/main"
parser = argparse.ArgumentParser()
parser.add_argument("--sdk", default=os.getenv("ANDROID_HOME"), type=Path)
parser.add_argument("--tools", type=Path, help="Android build-tools directory")
parser.add_argument("--platform", type=Path, help="Path to android.jar")
parser.add_argument("--keystore", type=Path, required=True)
parser.add_argument("--output", type=Path, help="Override the versioned APK path")
args = parser.parse_args()
if not args.tools and not args.sdk:
    parser.error("Provide --sdk or set ANDROID_HOME")
tools = args.tools or args.sdk / "build-tools/35.0.0"
if not args.sdk and not args.platform:
    parser.error("Supply --sdk or --platform")
platform = args.platform or args.sdk / "platforms/android-35/android.jar"
config = (project / "app/build.gradle").read_text(encoding="utf-8")
def setting(key):
    return re.search(r"(?m)^\s*" + key + r"\s+'?([\w.]+)",config).group(1)
def java_tool(*cmd):
    subprocess.run(["java",*cmd],check=True)
output = (args.output or project / "build" / f"投资账本-{setting('versionName')}.apk").resolve()
if output.exists():
    parser.error("Output already exists. Move it to a backup first.")
output.parent.mkdir(exist_ok=True,parents=True)
with tempfile.TemporaryDirectory() as tmp:
    work = Path(tmp)
    classes = work / "classes"
    classes.mkdir()
    java_tool("-m","jdk.compiler/com.sun.tools.javac.Main","-encoding","UTF-8","-source","8","-target","8",
              "-bootclasspath",platform,"-d",classes,*sorted((src/"java").rglob("*.java")))
    java_tool("-cp",tools/"lib/d8.jar","com.android.tools.r8.D8","--lib",platform,
              "--release","--min-api",setting("minSdk"),"--output",work,*sorted(classes.rglob("*.class")))
    aapt = tools / ("aapt2.exe" if os.name == "nt" else "aapt2")
    ElementTree.register_namespace("android","http://schemas.android.com/apk/res/android")
    manifest = ElementTree.parse(src / "AndroidManifest.xml")
    manifest.getroot().set("package",setting("applicationId"))
    manifest.write(work/"AndroidManifest.xml",encoding="utf-8",xml_declaration=True)
    subprocess.run([aapt,"compile","--dir",src/"res","-o",work/"compiled.zip"],check=True)
    subprocess.run([aapt,"link","-I",platform,"--manifest",work/"AndroidManifest.xml",
                    "--min-sdk-version",setting("minSdk"),"--target-sdk-version",setting("targetSdk"),
                    "--version-code",setting("versionCode"),"--version-name",setting("versionName"),
                    "-o",work/"resources.apk",work/"compiled.zip"],check=True)
    with zipfile.ZipFile(work/"resources.apk") as template:
        payload = {item:template.read(item) for item in template.namelist()}
    payload["classes.dex"] = (work/"classes.dex").read_bytes()
    for asset in sorted((src/"assets").rglob("*")):
        if asset.is_file():
            payload[asset.relative_to(src).as_posix()] = asset.read_bytes()
    unsigned = work/"unsigned.apk"
    with zipfile.ZipFile(unsigned, "w") as apk:
        for name,body in payload.items():
            item = zipfile.ZipInfo(name)
            if name == "resources.arsc" or name.endswith(".gz"):
                # Android requires the uncompressed resource table to be 4-byte aligned.
                pad = -(apk.fp.tell() + 30 + len(name.encode())) % 4
                if pad:
                    item.extra = struct.pack("<HH",0xffff,pad) + bytes(pad)
            else:
                item.compress_type = zipfile.ZIP_DEFLATED
            apk.writestr(item,body)
    signer = ["java","-jar",tools/"lib/apksigner.jar"]
    passwd = ["--ks-pass","env:LEDGER_STORE_PASSWORD"] if "LEDGER_STORE_PASSWORD" in os.environ else []
    subprocess.run(signer+["sign","--ks",args.keystore,"--ks-key-alias","investment-ledger",
                           *passwd,"--v4-signing-enabled","false","--out",output,unsigned],check=True)
    subprocess.run(signer+["verify","--verbose","--print-certs",output],check=True)
    with zipfile.ZipFile(output) as apk:
        if apk.testzip() or any(apk.read(k)!=v for k,v in payload.items()):
            raise ValueError("Unexpected content in signed APK")
    print(output)

