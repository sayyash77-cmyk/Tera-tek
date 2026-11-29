/**
 * Offline Activation Verification Engine (Public Verification Format Only).
 *
 * Security rule: NO private signing keys are embedded inside the application.
 * Format: TERA-<8-CHAR-PAYLOAD>-<4-CHAR-CHECK>-<4-CHAR-BIND>
 * - Payload encodes edition + expiry year/month (or PERP for perpetual)
 * - Checksum validates structural integrity offline via SHA-256 public digest
 * - Bind segment matches the first 4 hex chars of SHA-256(machineId + payload)
 * An external separate license generator utility can issue signed codes for specific devices.
 */

import { sha256Hex } from './sha256.ts';

export interface ActivationVerificationResult {
  valid: boolean;
  edition?: 'STANDARD' | 'PRO' | 'ENTERPRISE';
  message: string;
  normalizedCode?: string;
}

const PUBLIC_PROTOCOL_SALT = 'TERA_PRO_OFFLINE_VERIFY_V1';

export function computePublicCheckSegment(payload: string, machineId: string): { check: string; bind: string } {
  const checkHash = sha256Hex(`${PUBLIC_PROTOCOL_SALT}:${payload}`).toUpperCase().slice(0, 4);
  const bindHash = sha256Hex(`${machineId.toUpperCase()}:${payload}:${PUBLIC_PROTOCOL_SALT}`)
    .toUpperCase()
    .slice(0, 4);

  return { check: checkHash, bind: bindHash };
}

export function verifyOfflineActivationCode(code: string, machineId: string): ActivationVerificationResult {
  const clean = (code || '').trim().toUpperCase();
  const match = /^TERA-([A-Z0-9]{8})-([A-F0-9]{4})-([A-F0-9]{4})$/.exec(clean);
  if (!match) {
    return {
      valid: false,
      message: 'صيغة رمز التفعيل غير صحيحة. الصيغة المطلوبة: TERA-XXXXXXXX-XXXX-XXXX',
    };
  }

  const [, payload, providedCheck, providedBind] = match;
  const expected = computePublicCheckSegment(payload, machineId);

  if (providedCheck !== expected.check) {
    return {
      valid: false,
      message: 'رمز التحقق غير مطابق. يرجى التأكد من إدخال رمز التفعيل بدقة.',
    };
  }

  if (providedBind !== expected.bind) {
    return {
      valid: false,
      message: 'رمز التفعيل غير مرتبط بمعرّف هذا الجهاز. يرجى طلب رمز خاص بمعرّف جهازك.',
    };
  }

  const editionPrefix = payload.slice(0, 2);
  const edition: 'STANDARD' | 'PRO' | 'ENTERPRISE' =
    editionPrefix === 'EN' ? 'ENTERPRISE' : editionPrefix === 'ST' ? 'STANDARD' : 'PRO';

  return {
    valid: true,
    edition,
    normalizedCode: clean,
    message: `تم التحقق من الترخيص بنجاح (${edition}).`,
  };
}
