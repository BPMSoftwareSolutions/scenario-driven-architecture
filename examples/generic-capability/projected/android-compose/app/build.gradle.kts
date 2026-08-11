// GENERATED PURE UI PROJECTION. Do not hand-edit.
plugins { id("com.android.application"); id("org.jetbrains.kotlin.android"); id("org.jetbrains.kotlin.plugin.compose") }
android { namespace = "sda.projected"; compileSdk = 35; defaultConfig { applicationId = "sda.projected.consumer"; minSdk = 26; targetSdk = 35; versionCode = 1; versionName = "0.0.0" }; buildFeatures { compose = true }; compileOptions { sourceCompatibility = JavaVersion.VERSION_21; targetCompatibility = JavaVersion.VERSION_21 }; kotlinOptions { jvmTarget = "21" } }
dependencies { implementation(project(":scenarioKernelCompose")) }
