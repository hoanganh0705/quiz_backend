import { HttpStatus } from '@nestjs/common';

import type { ProblemCodeInfo } from '../problem-code.types';

export const VipProblemCodeMapping = {
  VIP_REQUIRED_LARGE_ROOM: {
    status: HttpStatus.FORBIDDEN,
    title: 'Forbidden',
    typeUri: 'https://api.quiz.local/problems/vip-required-large-room',
  },
  VIP_REQUIRED_COLLECTION_LIMIT: {
    status: HttpStatus.FORBIDDEN,
    title: 'Forbidden',
    typeUri: 'https://api.quiz.local/problems/vip-required-collection-limit',
  },
  VIP_REQUIRED_PRACTICE_MISSED: {
    status: HttpStatus.FORBIDDEN,
    title: 'Forbidden',
    typeUri: 'https://api.quiz.local/problems/vip-required-practice-missed',
  },
  VIP_INVALID_GRANT_CONFIG: {
    status: HttpStatus.BAD_REQUEST,
    title: 'BadRequest',
    typeUri: 'https://api.quiz.local/problems/vip-invalid-grant-config',
  },
} as const satisfies Record<string, ProblemCodeInfo>;
