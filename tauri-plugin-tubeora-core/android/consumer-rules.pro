# TubeOra core plugin consumer rules.
# NewPipeExtractor drives Rhino (JS deobfuscation) and protobuf-lite
# reflectively; keep those, the extractor itself and this plugin intact
# under R8 so extraction keeps working in release builds.

-keep class com.tubeora.core.** { *; }
-keep class org.schabi.newpipe.extractor.** { *; }
-keep class org.mozilla.javascript.** { *; }
-keep class org.mozilla.classfile.ClassFileWriter
-dontwarn org.mozilla.javascript.tools.**
-keep class com.google.protobuf.** { *; }
-dontwarn org.mozilla.javascript.**
-dontwarn com.google.protobuf.**
