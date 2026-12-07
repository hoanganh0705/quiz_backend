import { Injectable } from '@nestjs/common';

import { ApiResponse } from '@/common/responses/api-response';

import type { ApiResponseEnvelope } from '@/common/responses/api-response';
import type { CoinSpendResponseDto } from '../../dto/response/coin-spend-response.dto';
import type {
  CoinTransactionDto,
  CoinTransactionsResponseDto,
} from '../../dto/response/coin-transactions.dto';
import type { CoinWalletResponseDto } from '../../dto/response/coin-wallet.dto';

@Injectable()
export class CoinPresenter {
  readonly getMyWallet = (
    payload: CoinWalletResponseDto,
  ): ApiResponseEnvelope<CoinWalletResponseDto> => ApiResponse.ok(payload);

  readonly getMyCoinTransactions = (
    payload: CoinTransactionsResponseDto,
  ): ApiResponseEnvelope<CoinTransactionDto[]> =>
    ApiResponse.page([...payload.items], {
      kind: 'cursor',
      limit: payload.pagination.limit,
      hasNextPage: payload.pagination.hasNextPage,
      nextCursor: payload.pagination.nextCursor,
    });

  readonly spendResult = (
    payload: CoinSpendResponseDto,
  ): ApiResponseEnvelope<CoinSpendResponseDto> => ApiResponse.ok(payload);
}
