import { BadRequestException, Injectable, type PipeTransform } from '@nestjs/common';

import { UUID_PATTERN } from '@/common/utils/id-generator';
import { DEFAULT_SLUG_PATTERN } from '@/common/utils/slug.util';

/**
 * Pipe that accepts either a UUID or a kebab-case slug and rejects anything
 * that looks like neither.
 *
 * The pipe is intentionally permissive: it does not enforce the version
 * nibble of UUIDs. Anything that is not a UUID must look like a valid
 * kebab-case slug, otherwise the request is rejected with a 400 (which the
 * global exception filter turns into a ProblemDetail).
 */
@Injectable()
export class ParseUUIDOrSlugPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (UUID_PATTERN.test(value)) {
      return value;
    }
    if (DEFAULT_SLUG_PATTERN.test(value)) {
      return value;
    }
    throw new BadRequestException('Path param must be a UUID or a kebab-case slug');
  }
}

/**
 * Plain helper used by controllers to dispatch on a path param. Delegates to
 * the authoritative `UUID_PATTERN` in `id-generator.ts`.
 */
export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}
