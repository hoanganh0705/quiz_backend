import { SetMetadata } from '@nestjs/common';

export const SKIP_RESPONSE_ENVELOPE_KEY = 'skipResponseEnvelope';

/**
 * Opt a controller or route handler out of `ResponseFormatInterceptor`'s
 * `{ data, meta }` envelope wrapping (e.g., payment gateway webhooks that
 * require provider-mandated response bodies such as `{ success: true }`).
 */
export const SkipResponseEnvelope = () => SetMetadata(SKIP_RESPONSE_ENVELOPE_KEY, true);
