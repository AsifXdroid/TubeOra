import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

repositories {
    google()
    mavenCentral()
    // No JitPack: NewPipeExtractor + its runtime jars are vendored in
    // libs/ (see libs/README.md). Gradle resolves the app module's
    // classpath against the app/root repositories, so a JitPack repo
    // declared here would not apply to the APK build.
}

android {
    namespace = "com.tubeora.core"
    compileSdk = 37

    defaultConfig {
        minSdk = 29

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        consumerProguardFiles("consumer-rules.pro")
    }

    compileOptions {
        // NewPipeExtractor v0.27.1 is built with a Java 17 toolchain and its
        // bytecode references java.time (native on API 29+), so compile at 17.
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_17
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.9.0")
    implementation("androidx.appcompat:appcompat:1.6.0")
    implementation("com.google.android.material:material:1.7.0")
    implementation("com.fasterxml.jackson.core:jackson-databind:2.15.3")
    // Extraction engine: NewPipeExtractor v0.27.1 + its runtime jars,
    // vendored in libs/ (copied, not forked — see libs/README.md for
    // provenance and the update procedure). Vendoring keeps the APK
    // build free of JitPack (app-classpath resolution ignores plugin
    // repositories) and works offline in CI.
    implementation(files(
        "libs/NewPipeExtractor-v0.27.1.jar",
        "libs/nanojson-e9d656dd.jar",
        "libs/jsoup-1.24.1.jar",
        "libs/protobuf-javalite-4.36.2.jar",
        "libs/rhino-1.8.1.jar",
        "libs/rhino-engine-1.8.1.jar",
        "libs/jsr305-3.0.2.jar",
    ))
    implementation("com.squareup.okhttp3:okhttp:5.5.1")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.5")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.1")
    implementation(project(":tauri-android"))
}
