import { Controller, Get, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { ApiAuthAction } from '@/common/swagger/swagger-decorators';

import { EntitlementService } from '../../application/entitlement.service';
import { VipStatusResponseDto } from '../../dto/response/vip-status-response.dto';

import type { JwtPayload } from '@/common/guards/jwt.guard';

@ApiTags('vip')
@Controller('vip')
export class VipController {
  constructor(private readonly entitlementService: EntitlementService) {}

  @Get('me')
  @ApiAuthAction({
    summary: 'Get current user VIP status and plan limits',
    description:
      'Returns the authenticated user tier (free or vip), active expiry, plan limits, and recent VIP pass grants.',
    operationId: 'getMyVipStatus',
  })
  @HttpCode(HttpStatus.OK)
  async getMyVipStatus(@CurrentUser() user: JwtPayload): Promise<VipStatusResponseDto> {
    const details = await this.entitlementService.getMyVipDetails(user.sub);
    return VipStatusResponseDto.fromDomain(details);
  }
}
