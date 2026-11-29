# سجل الأخطاء والإصلاحات — Tera Pro (BUGS)

## الأخطاء المفتوحة
لا توجد أخطاء مفتوحة حاليًا.

## الأخطاء التي تم اكتشافها وإصلاحها أثناء التحقق
| المعرف | الوصف | السبب الجذري | الإصلاح | الحالة |
|---|---|---|---|---|
| BUG-001 | خطأ TypeScript `TS2322` عند تعيين `CapacityState` في `src/services/commerceService.ts` (الأسطر 174، 615، 1122، 1351) | استنتاج نوع `capState` من `getCapacityState(db)` على أنه يتضمن `updatedAt: string` بينما دوال محرك السعة تُرجع `CapacityState` النقي | تحديد نوع المتغير صراحةً كـ `let capState: CapacityState` في المواضع الأربعة | تم الإصلاح والتحقق |
| BUG-002 | خطأ TypeScript `TS2339` و `TS2352` على نتيجة `getSalesInvoiceById` في `src/services/commerceService.ts` و `tests/integration.test.ts` | انتشار كائن `Record<string, unknown>` أخفى خاصيتي `id` و `invoice_no` في النوع المُستنتج | إضافة توقيع إرجاع صريح `Record<string, unknown> & { id: number; invoice_no: string; items: unknown[] }` لدالة `getSalesInvoiceById` | تم الإصلاح والتحقق |
| SEC-001 | استخدام `el.innerHTML` وعنوان غير مهرب في تصدير نسخة HTML داخل `src/pdf/PrintDocumentModal.tsx` | دمج مباشر لسلسلة نصية عند بناء ملف التصدير | استبدالها بـ `XMLSerializer` على نسخة DOM مستنسخة مع تهريب HTML لعنوان المستند وتنظيف اسم الملف | تم الإصلاح والتحقق |
| NOTE-001 | تحذير `__dirname` في `vite.config.ts` أثناء تشغيل Vitest | استخدام `__dirname` ضمن حزمة ESM في إعداد Vite الموروث | تحذير غير معطّل؛ جميع الاختبارات والبناء تنجح بالكامل | مُراقَب |
