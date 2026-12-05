import { HttpStatus } from '@nestjs/common';

import type { ProblemCodeInfo } from '../problem-code.types';

export const CommonProblemCodeMapping = {
  REFERENCED_ENTITY_NOT_FOUND: {
    status: HttpStatus.NOT_FOUND,
    title: 'NotFound',
    typeUri: 'https://api.quiz.local/problems/referenced-entity-not-found',
  },
  REFERENCED_ENTITY_INVALID: {
    status: HttpStatus.BAD_REQUEST,
    title: 'BadRequest',
    typeUri: 'https://api.quiz.local/problems/referenced-entity-invalid',
  },
  JSONB_PAYLOAD_TOO_LARGE: {
    status: HttpStatus.PAYLOAD_TOO_LARGE,
    title: 'PayloadTooLarge',
    typeUri: 'https://api.quiz.local/problems/jsonb-payload-too-large',
  },
} as const satisfies Readonly<Record<string, ProblemCodeInfo>>;
