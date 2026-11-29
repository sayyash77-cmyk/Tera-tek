/**
 * Arabic Number-to-Words (تفقيط المبالغ) Engine.
 * Supports currencies (SAR, YER, USD, EGP, AED, JOD, IQD, SYP) and fractional parts.
 */

export interface CurrencyGrammar {
  singular: string;
  dual: string;
  plural: string;
  subSingular: string;
  subDual: string;
  subPlural: string;
}

const CURRENCIES: Record<string, CurrencyGrammar> = {
  YER: { singular: 'ريال يمني', dual: 'ريالان يمنيان', plural: 'ريالات يمنية', subSingular: 'فلس', subDual: 'فلسان', subPlural: 'فلوس' },
  SAR: { singular: 'ريال سعودي', dual: 'ريالان سعوديان', plural: 'ريالات سعودية', subSingular: 'هللة', subDual: 'هللتان', subPlural: 'هللات' },
  USD: { singular: 'دولار أمريكي', dual: 'دولاران أمريكيان', plural: 'دولارات أمريكية', subSingular: 'سنت', subDual: 'سنتان', subPlural: 'سنتات' },
  EGP: { singular: 'جنيه مصري', dual: 'جنيهان مصريان', plural: 'جنيهات مصرية', subSingular: 'قرش', subDual: 'قرشان', subPlural: 'قروش' },
  AED: { singular: 'درهم إماراتي', dual: 'درهمان إماراتيان', plural: 'دراهم إماراتية', subSingular: 'فلس', subDual: 'فلسان', subPlural: 'فلوس' },
  JOD: { singular: 'دينار أردني', dual: 'ديناران أردنيان', plural: 'دنانير أردنية', subSingular: 'قرش', subDual: 'قرشان', subPlural: 'قروش' },
  IQD: { singular: 'دينار عراقي', dual: 'ديناران عراقيان', plural: 'دنانير عراقية', subSingular: 'فلس', subDual: 'فلسان', subPlural: 'فلوس' },
  SYP: { singular: 'ليرة سورية', dual: 'ليرتان سوريتان', plural: 'ليرات سورية', subSingular: 'قرش', subDual: 'قرشان', subPlural: 'قروش' },
};

const ONES = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'];
const TENS = ['', 'عشرة', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const TEENS = [
  'عشرة',
  'أحد عشر',
  'اثنا عشر',
  'ثلاثة عشر',
  'أربعة عشر',
  'خمسة عشر',
  'ستة عشر',
  'سبعة عشر',
  'ثمانية عشر',
  'تسعة عشر',
];
const HUNDREDS = ['', 'مئة', 'مئتان', 'ثلاثمئة', 'أربعمئة', 'خمسمئة', 'ستمئة', 'سبعمئة', 'ثمانمئة', 'تسعمئة'];

function convertBelowThousand(n: number): string {
  const num = Math.floor(n);
  if (num === 0) return '';
  const parts: string[] = [];

  const h = Math.floor(num / 100);
  const rem = num % 100;

  if (h > 0) parts.push(HUNDREDS[h]);

  if (rem > 0) {
    if (rem < 10) {
      parts.push(ONES[rem]);
    } else if (rem < 20) {
      parts.push(TEENS[rem - 10]);
    } else {
      const u = rem % 10;
      const t = Math.floor(rem / 10);
      if (u > 0) {
        parts.push(`${ONES[u]} و${TENS[t]}`);
      } else {
        parts.push(TENS[t]);
      }
    }
  }

  return parts.join(' و');
}

function groupWithScale(
  n: number,
  singular: string,
  dual: string,
  plural: string,
  accusative: string
): string {
  if (n === 0) return '';
  if (n === 1) return singular;
  if (n === 2) return dual;
  if (n >= 3 && n <= 10) return `${convertBelowThousand(n)} ${plural}`;
  return `${convertBelowThousand(n)} ${accusative}`;
}

export function numberToArabicWords(value: number): string {
  const num = Math.floor(Math.abs(value));
  if (num === 0) return 'صفر';

  const billions = Math.floor(num / 1_000_000_000);
  const millions = Math.floor((num % 1_000_000_000) / 1_000_000);
  const thousands = Math.floor((num % 1_000_000) / 1_000);
  const rest = num % 1_000;

  const parts: string[] = [];
  if (billions > 0) parts.push(groupWithScale(billions, 'مليار', 'ملياران', 'مليارات', 'مليار'));
  if (millions > 0) parts.push(groupWithScale(millions, 'مليون', 'مليونان', 'ملايين', 'مليون'));
  if (thousands > 0) parts.push(groupWithScale(thousands, 'ألف', 'ألفان', 'آلاف', 'ألف'));
  if (rest > 0) parts.push(convertBelowThousand(rest));

  return parts.join(' و');
}

function currencyLabel(n: number, g: CurrencyGrammar, isSub = false): string {
  const mod100 = n % 100;
  const s = isSub ? g.subSingular : g.singular;
  const d = isSub ? g.subDual : g.dual;
  const p = isSub ? g.subPlural : g.plural;
  if (n === 1) return s;
  if (n === 2) return d;
  if (mod100 >= 3 && mod100 <= 10) return p;
  return s;
}

export function tafqeetAmount(amount: number, currencyCode = 'USD'): string {
  if (!Number.isFinite(amount)) return 'صفر';
  const grammar = CURRENCIES[currencyCode] ?? CURRENCIES.USD;
  const negative = amount < 0;
  const abs = Math.round(Math.abs(amount) * 100) / 100;
  const intPart = Math.floor(abs);
  const fracPart = Math.round((abs - intPart) * 100);

  const intWords =
    intPart === 0
      ? `صفر ${grammar.singular}`
      : intPart === 1
        ? grammar.singular
        : intPart === 2
          ? grammar.dual
          : `${numberToArabicWords(intPart)} ${currencyLabel(intPart, grammar, false)}`;

  const fracWords =
    fracPart > 0
      ? fracPart === 1
        ? grammar.subSingular
        : fracPart === 2
          ? grammar.subDual
          : `${numberToArabicWords(fracPart)} ${currencyLabel(fracPart, grammar, true)}`
      : '';

  const prefix = negative ? 'سالب ' : '';
  if (fracWords) {
    return `فقط ${prefix}${intWords} و${fracWords} لا غير`;
  }
  return `فقط ${prefix}${intWords} لا غير`;
}
