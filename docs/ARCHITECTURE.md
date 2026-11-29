# البنية الهندسية لنظام Tera Pro (ARCHITECTURE)

## الطبقات المعمارية (Clean Layered Architecture)

1. **طبقة النطاق وقواعد الأعمال (`src/domain/`)** — مستقلة 100% عن UI و Express:
   - `money.ts`: تقريب مالي دقيق (منزلتان عشريتان للعملة و4 منازل لمتوسط تكلفة الجيجابايت) لمنع أخطاء الفاصلة العائمة.
   - `tafqeet.ts`: محرك تفقيط المبالغ باللغة العربية الفصحى مع دعم العملات والكسور.
   - `capacityEngine.ts`: قواعد متوسط التكلفة المرجح المتحرك، فصل العجز عن المخزون الفعلي، تغطية العجز، وإعادة الحساب التاريخي.
   - `accountingEngine.ts`: التحقق من توازن القيود (`المدين == الدائن`)، حساب أرصدة الحسابات حسب طبيعتها، ميزان المراجعة، وقائمة الدخل.
   - `depreciationEngine.ts`: حساب الإهلاك بطريقة القسط الثابت والقسط المتناقص مع منع تجاوز القيمة المتبقية.
   - `activationEngine.ts`: التحقق المحلي من رموز التفعيل دون تضمين مفاتيح توقيع خاصة.
   - `backupValidator.ts`: فحص سلامة ملفات النسخ الاحتياطي (المخطط، توازن القيود، عدم سلبية المخزون، سلامة الروابط).

2. **طبقة قاعدة البيانات (`src/db/`)**:
   - `database.ts`: إدارة اتصال SQLite عبر `better-sqlite3` مع تفعيل `foreign_keys = ON` ووضع `WAL`.
   - `schema.ts`: تعريف كامل الجداول والفهارس والقيود (`CHECK`, `UNIQUE`, `FOREIGN KEY`).
   - `seed.ts`: تهيئة البيانات النظامية الأساسية فقط (دليل الحسابات، الصندوق الرئيسي، المستودع الرئيسي، تصنيفات المصروفات، الإعدادات الافتراضية) دون أي بيانات وهمية.

3. **طبقة الخدمات المعاملاتية (`src/services/`)**:
   - تغليف كل عملية مالية أو مخزنية داخل معاملة ذرية `db.transaction(...)` لضمان عدم ترك أي عملية في حالة جزئية.
   - كل خدمة تسجل الأثر في الجداول التشغيلية + القيد اليومي المتوازن + سجل العمليات (`audit_logs`).
   - تشمل: `masterService`, `capacityService`, `printedCardsService`, `salesService`, `purchasesService`, `paymentsService`, `treasuriesService`, `expensesService`, `returnsService`, `accountingService`, `assetsService`, `reportsService`, `dashboardService`, `backupService`, `settingsService`.

4. **طبقة واجهة البرمجة (`src/api/`)**:
   - مسارات REST منظمة تحت `/api/*` مع التحقق الصارم من المدخلات والاستعلامات المعلمية (Parameterized Queries) فقط.

5. **طبقة واجهة المستخدم (`src/components/`, `src/pages/`, `src/pdf/`)**:
   - تطبيق React 19 عربي بالكامل (RTL حقيقي) متجاوب للهواتف والشاشات الكبيرة.
   - وضع فاتح ووضع داكن متكامل.
   - محرك طباعة ومعاينة PDF مستقل (`src/pdf/PrintDocumentModal.tsx`) يدعم A4 و 80mm.
   - دعم PWA للتثبيت على Android والعمل المحلي.
