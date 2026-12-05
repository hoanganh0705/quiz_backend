import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AuditLogService } from '@/common/audit/audit-log.service';
import { Permissions } from '@/common/authorization/decorators/permissions.decorator';
import { Permission } from '@/common/authorization/permissions';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { JwtPayload } from '@/common/guards/jwt.guard';
import { ApiResponse } from '@/common/responses/api-response';
import { ApiAuthAction } from '@/common/swagger/swagger-decorators';
import {
  PAYMENT_REPOSITORY_PORT,
  type PaymentRepositoryPort,
} from '../../domain/ports/payment-repository.port';
import { PaymentCatalogService } from '../../application/payment-catalog.service';
import { decodeOrderCursor, encodeOrderCursor } from '../../application/payment-checkout.service';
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

@ApiTags('admin-payments')
@Controller('admin/payments')
export class PaymentAdminController {
  constructor(
    @Inject(PAYMENT_REPOSITORY_PORT)
    private readonly repository: PaymentRepositoryPort,
    private readonly reconciliationService: PaymentReconciliationService,
    private readonly refundService: PaymentRefundService,
    private readonly catalogService: PaymentCatalogService,
    private readonly auditLog: AuditLogService,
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
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const decoded = query.cursor ? decodeOrderCursor(query.cursor) : null;

    const rows = await this.repository.listOrdersForAdmin({
      status: query.status,
      userId: query.userId,
      providerOrderCode: query.providerOrderCode,
      cursorCreatedAt: decoded?.createdAt ?? null,
      cursorOrderId: decoded?.orderId ?? null,
      limit: limit + 1,
    });

    const hasNextPage = rows.length > limit;
    const items = hasNextPage ? rows.slice(0, limit) : rows;
    const last = items[items.length - 1];
    const nextCursor = hasNextPage && last ? encodeOrderCursor(last.createdAt, last.orderId) : null;

    return this.presenter.orderPage({ items, hasNextPage, nextCursor, limit });
  }

  @Post('orders/:orderId/reconcile')
  @Permissions(Permission.PAYMENT_READ)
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
    return ApiResponse.ok({
      refund: result.refund,
      orderStatus: result.order.status,
      refundedAmountMinor: result.order.refundedAmountMinor,
    });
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
    const product = await this.catalogService.upsertProduct({
      sku: body.sku,
      productType: body.productType,
      name: body.name,
      description: body.description,
      currency: body.currency,
      amountMinor: body.amountMinor,
      grantConfig: body.grantConfig,
      isActive: body.isActive ?? true,
      sortOrder: body.sortOrder ?? 0,
    });

    await this.auditLog.record({
      domain: 'payment',
      action: 'payment.product.upsert',
      eventType: 'payment_admin_product_upserted',
      actorId: admin.sub,
      ipAddress: req.ip ?? null,
      metadata: {
        productId: product.productId,
        sku: product.sku,
        amountMinor: product.amountMinor,
        isActive: product.isActive,
      },
    });

    return this.presenter.product(product);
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
    const product = await this.catalogService.updateProduct(productId, body);

    await this.auditLog.record({
      domain: 'payment',
      action: 'payment.product.update',
      eventType: 'payment_admin_product_updated',
      actorId: admin.sub,
      ipAddress: req.ip ?? null,
      metadata: {
        productId: product.productId,
        sku: product.sku,
        patch: body,
      },
    });

    return this.presenter.product(product);
  }
}
