import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { ApiAuthAction } from '@/common/swagger/swagger-decorators';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { JwtPayload } from '@/common/guards/jwt.guard';
import { PaymentCatalogService } from '../../application/payment-catalog.service';
import { PaymentCheckoutService } from '../../application/payment-checkout.service';
import {
  CancelPaymentOrderDto,
  CreatePaymentOrderDto,
  ListPaymentOrdersQueryDto,
  ListPaymentProductsQueryDto,
} from '../../dto/request/payment-request.dto';
import { PaymentPresenter } from '../presenters/payment.presenter';

const IDEMPOTENCY_HEADER = 'idempotency-key' as const;
const CHECKOUT_THROTTLE = { default: { limit: 10, ttl: 60_000 } } as const;

@ApiTags('payments')
@Controller('payments')
export class PaymentController {
  constructor(
    private readonly catalogService: PaymentCatalogService,
    private readonly checkoutService: PaymentCheckoutService,
    private readonly presenter: PaymentPresenter,
  ) {}

  @Get('products')
  @ApiAuthAction({
    summary: 'List active payment products',
    description: 'Returns active coin packs or prepaid passes available for purchase.',
    operationId: 'listPaymentProducts',
  })
  @HttpCode(HttpStatus.OK)
  async listProducts(@Query() query: ListPaymentProductsQueryDto) {
    const products = await this.catalogService.listActiveProducts({
      currency: query.currency,
      productType: query.type,
    });
    return this.presenter.products(products);
  }

  @Post('orders')
  @Throttle(CHECKOUT_THROTTLE)
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Client-generated unique key (e.g. UUID) preventing duplicate checkout links.',
  })
  @ApiAuthAction({
    summary: 'Create a payment checkout order',
    description:
      'Creates a payment order and VietQR checkout instruction (or returns the existing order idempotently for the same Idempotency-Key).',
    operationId: 'createPaymentOrder',
  })
  async createOrder(
    @CurrentUser() user: JwtPayload,
    @Body() body: CreatePaymentOrderDto,
    @Headers(IDEMPOTENCY_HEADER) idempotencyKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.checkoutService.createOrder({
      userId: user.sub,
      productSku: body.productSku,
      idempotencyKey: idempotencyKey ?? '',
    });

    res.status(result.isReplay ? HttpStatus.OK : HttpStatus.CREATED);
    return this.presenter.orderDetail(result.order, result.attempt, !result.isReplay);
  }

  @Get('orders')
  @ApiAuthAction({
    summary: 'List my payment orders',
    description: 'Cursor-paginated purchase history for the authenticated user, newest first.',
    operationId: 'listMyPaymentOrders',
  })
  @HttpCode(HttpStatus.OK)
  async listOrders(@CurrentUser() user: JwtPayload, @Query() query: ListPaymentOrdersQueryDto) {
    const page = await this.checkoutService.listUserOrders({
      userId: user.sub,
      status: query.status,
      cursor: query.cursor,
      limit: query.limit,
    });
    return this.presenter.orderPage(page);
  }

  @Get('orders/:orderId')
  @ApiAuthAction({
    summary: 'Get payment order details',
    description:
      'Returns order status and active VietQR/checkout instruction for the authenticated owner.',
    operationId: 'getMyPaymentOrder',
  })
  @HttpCode(HttpStatus.OK)
  async getOrder(
    @CurrentUser() user: JwtPayload,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    const detail = await this.checkoutService.getUserOrder(user.sub, orderId);
    return this.presenter.orderDetail(detail.order, detail.attempt);
  }

  @Post('orders/:orderId/cancel')
  @ApiAuthAction({
    summary: 'Cancel a pending payment order',
    description: 'Cancels an unpaid pending order and attempts to cancel the PayOS payment link.',
    operationId: 'cancelMyPaymentOrder',
  })
  @HttpCode(HttpStatus.OK)
  async cancelOrder(
    @CurrentUser() user: JwtPayload,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() body: CancelPaymentOrderDto,
  ) {
    const order = await this.checkoutService.cancelUserOrder(user.sub, orderId, body.reason);
    return this.presenter.orderSummary(order);
  }
}
