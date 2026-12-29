# ProGuard rules for Mahdy Group Bourse WebView app
-keepattributes JavascriptInterface
-keepclassmembers class com.mahdygroup.bourse.MainActivity$AndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
