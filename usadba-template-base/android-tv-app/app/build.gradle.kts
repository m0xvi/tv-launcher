plugins {
    id("com.android.application") version "8.7.3"
    id("org.jetbrains.kotlin.android") version "2.0.21"
}

android {
    namespace = "com.smarthoteltv.kiosk"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.smarthoteltv.kiosk"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    buildFeatures {
        buildConfig = true
    }

    // The kiosk loads exactly one server (AUD-041). Pass it at build time:
    //   ./gradlew assembleRelease -PkioskServerUrl=https://tv.example-hotel.com
    // Debug builds default to the Android emulator's host loopback.
    val kioskServerUrl = (project.findProperty("kioskServerUrl") as String?)?.trimEnd('/')

    buildTypes {
        debug {
            buildConfigField("String", "KIOSK_SERVER_URL", "\"${kioskServerUrl ?: "http://10.0.2.2:3001"}\"")
        }
        release {
            // Checked in preReleaseBuild below, so debug builds configure without it.
            buildConfigField("String", "KIOSK_SERVER_URL", "\"${kioskServerUrl ?: ""}\"")
            isMinifyEnabled = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt")
            )
        }
        // Isolated, manually launched CI test app; not a production release.
        create("pilot") {
            initWith(getByName("release"))
            applicationIdSuffix = ".pilot"
            isDebuggable = false
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
            matchingFallbacks += listOf("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}

// Production remains HTTPS-only. The isolated pilot may use only the agreed LAN origin.
tasks.configureEach {
    if (name == "preReleaseBuild" || name == "prePilotBuild") {
        doFirst {
            val url = (project.findProperty("kioskServerUrl") as String?)?.trimEnd('/')
                ?: throw GradleException("A kioskServerUrl is required")
            val pilotHttp = name == "prePilotBuild" && url == "http://tv.agroup.local:3001"
            if (!url.startsWith("https://") && !pilotHttp) {
                throw GradleException("Release requires HTTPS; pilot HTTP is restricted to the agreed LAN origin")
            }
        }
    }
}

// The pilot bundles a tested frontend, not fetched executable code, for offline start.
// Build it first with `npm ci && npm run build` in the application directory.
val offlineFrontend = layout.buildDirectory.dir("generated/tvOfflineAssets")
val copyPilotFrontend by tasks.registering(Sync::class) {
    val source = rootProject.projectDir.parentFile.resolve("dist")
    from(source) { into("tv-offline") }
    into(offlineFrontend)
    doFirst {
        check(source.resolve("index.html").isFile) { "Pilot frontend missing: run npm ci && npm run build in usadba-template-base first" }
    }
}
android.sourceSets.getByName("pilot").assets.srcDir(offlineFrontend)
tasks.configureEach { if (name == "prePilotBuild") dependsOn(copyPilotFrontend) }
