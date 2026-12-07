import { registerAs } from '@nestjs/config';

export const supportConfig = registerAs('support', () => ({
  email: process.env.SUPPORT_EMAIL?.trim() || 'support@quizhub.com',
  responseSla: process.env.SUPPORT_RESPONSE_SLA?.trim() || 'Under 4 hours',
  businessHours: process.env.SUPPORT_BUSINESS_HOURS?.trim() || 'Monday – Friday, 9am – 6pm EST',
}));

export type SupportConfig = ReturnType<typeof supportConfig>;
