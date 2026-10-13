import { ref } from 'vue';
import { productReviewCandidatesSchema, type ProductPublic } from '@ruiding/shared';
import { ApiClientError } from '../api/client';

export function useProductReview() {
  const candidates = ref<ProductPublic[]>([]);
  const reason = ref('');
  const fingerprint = ref('');
  function reset() {
    candidates.value = [];
    reason.value = '';
    fingerprint.value = '';
  }
  function handle(error: unknown) {
    if (!(error instanceof ApiClientError)) return false;
    if (error.envelope.error.code === 'STALE_WRITE') reset();
    const fields = error.envelope.error.fields;
    if (
      error.envelope.error.code !== 'DUPLICATE_PRODUCT' ||
      !fields?.candidates ||
      !fields.reviewFingerprint
    )
      return false;
    candidates.value = productReviewCandidatesSchema.parse(JSON.parse(fields.candidates));
    fingerprint.value = fields.reviewFingerprint;
    reason.value = '';
    return true;
  }
  function payload() {
    return fingerprint.value
      ? { reviewFingerprint: fingerprint.value, reviewReason: reason.value.trim() || undefined }
      : {};
  }
  return { candidates, reason, fingerprint, reset, handle, payload };
}
