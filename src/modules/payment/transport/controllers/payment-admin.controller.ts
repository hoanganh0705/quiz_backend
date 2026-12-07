import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { Permissions } from '@/common/authorization/decorators/permissions.decorator';
import { Permission } from '@/common/authorization/permissions';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { ApiResponse } from '@/common/responses/api-response';
import { ApiAuthAction } from '@/common/swagger/swagger-decorators';

import { PaymentCatalogService } from '../../application/payment-catalog.service';
import { PaymentCheckoutService } from '../../application/payment-checkout.service';
import { PaymentReconciliationService } from '../../application/payment-reconciliation.service';
import { PaymentRefundService } from '../../application/payment-refund.service';
import {
  AdminCompleteRefundDto,
  AdminCreateRefundDto,
  AdminListPaymentOrdersQueryDto,
  AdminUpdatePaymentProductDto,
  AdminUpsertPaymentProductDto,
} from '../../dto/request/payment-admin-request.dto';
import { PaymentPresenter } from '../presenters/payment.presenter';

import type { Request } from 'express';
import type { JwtPayload } from '@/common/guards/jwt.guard';

@ApiTags('admin-payments')
@Controller('admin/payments')
export class PaymentAdminController {
  constructor(
    private readonly checkoutService: PaymentCheckoutService,
    private readonly reconciliationService: PaymentReconciliationService,
    private readonly refundService: PaymentRefundService,
    private readonly catalogService: PaymentCatalogService,
    private readonly presenter: PaymentPresenter,
  ) {}

  @Get('orders')
  @Permissions(Permission.PAYMENT_READ)
  @ApiAuthAction({
    summary: 'List payment orders (admin)',
    description:
      'Filterable cursor-paginated ops queue for payment orders (supports status, userId, and providerOrderCode filters).',
    operationId: 'adminListPaymentOrders',
  })
  @HttpCode(HttpStatus.OK)
  async listOrders(@Query() query: AdminListPaymentOrdersQueryDto) {
    const page = await this.checkoutService.listAdminOrders({
      status: query.status,
      userId: query.userId,
      providerOrderCode: query.providerOrderCode,
      cursor: query.cursor,
      limit: query.limit,
    });
    return this.presenter.orderPage(page);
  }

  @Post('orders/:orderId/reconcile')
  @Permissions(Permission.PAYMENT_REFUND)
  @ApiAuthAction({
    summary: 'Sync payment order with gateway (admin)',
    description:
      'Queries the payment gateway (e.g. PayOS) for live status and auto-heals missed webhooks idempotently.',
    operationId: 'adminReconcilePaymentOrder',
  })
  @HttpCode(HttpStatus.OK)
  async reconcileOrder(
    @CurrentUser() admin: JwtPayload,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Req() req: Request,
  ) {
    const result = await this.reconciliationService.reconcileOrder(orderId, {
      adminUserId: admin.sub,
      ipAddress: req.ip ?? null,
    });
    return ApiResponse.ok(result);
  }

  @Post('orders/:orderId/retry-fulfillment')
  @Permissions(Permission.PAYMENT_REFUND)
  @ApiAuthAction({
    summary: 'Retry fulfillment for a paid order (admin)',
    description:
      'Retries coin fulfillment on orders stuck in fulfillment_failed or requires_review.',
    operationId: 'adminRetryPaymentFulfillment',
  })
  @HttpCode(HttpStatus.OK)
  async retryFulfillment(
    @CurrentUser() admin: JwtPayload,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Req() req: Request,
  ) {
    const order = await this.refundService.retryFulfillment({
      orderId,
      adminUserId: admin.sub,
      ipAddress: req.ip ?? null,
    });
    return this.presenter.orderSummary(order);
  }

  @Post('orders/:orderId/refunds')
  @Permissions(Permission.PAYMENT_REFUND)
  @ApiAuthAction({
    summary: 'Initiate a full or partial refund (admin)',
    description:
      'Atomically claws back proportional coins (preserving balance >= 0) and opens a processing refund record.',
    operationId: 'adminInitiatePaymentRefund',
  })
  @HttpCode(HttpStatus.CREATED)
  async initiateRefund(
    @CurrentUser() admin: JwtPayload,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() body: AdminCreateRefundDto,
    @Req() req: Request,
  ) {
    const refund = await this.refundService.initiateRefund({
      orderId,
      amountMinor: body.amountMinor,
      reason: body.reason,
      refundMethod: body.refundMethod ?? 'manual_bank_transfer',
      allowPartialClawback: body.allowPartialClawback ?? false,
      adminUserId: admin.sub,
      ipAddress: req.ip ?? null,
    });
    return this.presenter.refund(refund, true);
  }

  @Post('refunds/:refundId/complete')
  @Permissions(Permission.PAYMENT_REFUND)
  @ApiAuthAction({
    summary: 'Complete a manual bank-transfer refund (admin)',
    description:
      'Records the bank payout reference, transitions refund to completed, updates order status, and emails receipt.',
    operationId: 'adminCompletePaymentRefund',
  })
  @HttpCode(HttpStatus.OK)
  async completeRefund(
    @CurrentUser() admin: JwtPayload,
    @Param('refundId', ParseUUIDPipe) refundId: string,
    @Body() body: AdminCompleteRefundDto,
    @Req() req: Request,
  ) {
    const result = await this.refundService.completeRefund({
      refundId,
      externalReference: body.externalReference,
      adminUserId: admin.sub,
      ipAddress: req.ip ?? null,
    });
    return this.presenter.refundCompleted(result.refund, result.order);
  }

  @Post('products')
  @Permissions(Permission.PAYMENT_CATALOG_MANAGE)
  @ApiAuthAction({
    summary: 'Create or upsert a payment product (admin)',
    description: 'Creates or updates a coin pack / prepaid pass SKU in payment_products.',
    operationId: 'adminUpsertPaymentProduct',
  })
  @HttpCode(HttpStatus.CREATED)
  async upsertProduct(
    @CurrentUser() admin: JwtPayload,
    @Body() body: AdminUpsertPaymentProductDto,
    @Req() req: Request,
  ) {
    const product = await this.catalogService.upsertProduct(
      {
        sku: body.sku,
        productType: body.productType,
        name: body.name,
        description: body.description,
        currency: body.currency,
        amountMinor: body.amountMinor,
        grantConfig: body.grantConfig,
        isActive: body.isActive ?? true,
        sortOrder: body.sortOrder ?? 0,
      },
      {
        adminUserId: admin.sub,
        ipAddress: req.ip ?? null,
      },
    );
    return this.presenter.product(product, true);
  }

  @Patch('products/:productId')
  @Permissions(Permission.PAYMENT_CATALOG_MANAGE)
  @ApiAuthAction({
    summary: 'Update a payment product (admin)',
    description: 'Updates price, active toggle, sort order, or coin grant configuration.',
    operationId: 'adminUpdatePaymentProduct',
  })
  @HttpCode(HttpStatus.OK)
  async updateProduct(
    @CurrentUser() admin: JwtPayload,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() body: AdminUpdatePaymentProductDto,
    @Req() req: Request,
  ) {
    const product = await this.catalogService.updateProduct(productId, body, {
      adminUserId: admin.sub,
      ipAddress: req.ip ?? null,
    });
    return this.presenter.product(product);
  }
}
