# دليل بناء ملف Android APK بدون خادم — Tera Pro

## كيف يعمل التطبيق بدون خادم (100% Offline)؟
تم تحويل تطبيق **Tera Pro** بالكامل ليعمل محليًا على جهاز Android دون أي خادم خارجي أو اتصال بالإنترنت:
- **قاعدة البيانات المحلية**: تعمل قاعدة بيانات SQLite الكاملة (29 جدولًا + القيد المزدوج + مخزون السعة والكروت) مباشرةً داخل الجهاز عبر محرك **SQLite WebAssembly (`sql.js`)** مع حفظ تلقائي فوري في **IndexedDB** بعد كل عملية.
- **حزمة Android الجاهزة**: تم تجهيز مشروع Android كامل داخل المجلد `/android` عبر **Capacitor** بمعرّف التطبيق `com.terapro.app` مع مزامنة ملفات الويب وملف `sql-wasm.wasm` داخل حزمة التطبيق نفسها.
- **النسخ الاحتياطي والاستعادة**: يعمل بالكامل على الجهاز بصيغة JSON مع بصمة تحقق `SHA-256` ولقطة أمان قبل الاستعادة.

---

## الطريقة الأولى (الأسرع — دون تثبيت Android Studio): عبر GitHub Actions
يحتوي المشروع على ملف بناء تلقائي جاهز في:
`/.github/workflows/build-android-apk.yml`

1. ارفع المشروع إلى مستودع GitHub (عام أو خاص).
2. افتح تبويب **Actions** في GitHub وشغّل سير العمل **Build Tera Pro Offline Android APK** (أو يعمل تلقائيًا عند الرفع إلى `main`).
3. بعد نحو دقيقتين، ستجد ملفي الـ APK جاهزين للتحميل في قسم **Artifacts**:
   - `TeraPro-Offline-Debug-APK` (`app-debug.apk`) — جاهز للتثبيت المباشر على هاتف Android فورًا.
   - `TeraPro-Offline-Release-Unsigned-APK` (`app-release-unsigned.apk`) — نسخة الإصدار لتوقيعها بمفتاحك الخاص عند النشر.

---

## الطريقة الثانية (محليًا على حاسوبك): عبر Android Studio أو Gradle
المتطلبات على جهازك: **Node.js 20+** و **JDK 21** و **Android Studio / Android SDK**.

```bash
# 1. تثبيت الاعتماديات
npm install

# 2. بناء الحزمة الإنتاجية ومزامنة مشروع Android
npm run android:sync

# 3-أ. بناء ملف APK مباشرة من سطر الأوامر:
cd android
./gradlew assembleDebug
# المسار الناتج: android/app/build/outputs/apk/debug/app-debug.apk

# أو 3-ب. فتح المشروع في Android Studio:
npm run android:open
# ثم من القائمة: Build -> Build Bundle(s) / APK(s) -> Build APK(s)
```
