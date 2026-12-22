import { Injectable } from '@nestjs/common';
import type {
  QuizInstanceDetailRow,
  QuizInstanceListRow,
  InstanceLeaderboardEntry,
  InstancePlayerWithProfile,
} from '../domain/ports';
import type { QuizInstanceStatus, QuizInstancePlayerStatus } from '../types/instance.types';
import {
  InstanceDetailResponseDto,
  InstanceListItemDto,
  InstanceLeaderboardEntryDto,
  InstancePlayerResponseDto,
} from '../dto/response';

@Injectable()
export class InstanceResponseMapper {
  toInstanceDetailResponse(
    row: QuizInstanceDetailRow,
    players: InstancePlayerResponseDto[] = [],
  ): InstanceDetailResponseDto {
    return {
      instanceId: row.instanceId,
      hostUserId: row.hostUserId,
      hostUsername: row.hostUsername,
      hostDisplayName: row.hostDisplayName,
      maxPlayers: row.maxPlayers,
      status: row.status as QuizInstanceStatus,
      difficulty: row.difficulty,
      durationMs: row.durationMs,
      passingScorePercent: row.passingScorePercent,
      rewardXp: row.rewardXp,
      quizId: row.quizId,
      quizTitle: row.quizTitle,
      quizSlug: row.quizSlug,
      createdAt: row.createdAt,
      startedAt: row.startedAt,
      countdownStartedAt: row.countdownStartedAt ?? null,
      closedAt: row.closedAt,
      updatedAt: row.updatedAt,
      players,
    };
  }

  toInstanceListItemResponse(
    row: QuizInstanceListRow,
    realTimeCount?: number,
  ): InstanceListItemDto {
    return {
      instanceId: row.instanceId,
      hostUserId: row.hostUserId,
      hostUsername: row.hostUsername,
      hostDisplayName: row.hostDisplayName,
      maxPlayers: row.maxPlayers,
      status: row.status as QuizInstanceStatus,
      difficulty: row.difficulty,
      durationMs: row.durationMs,
      quizId: row.quizId,
      quizTitle: row.quizTitle,
      quizSlug: row.quizSlug,
      playerCount:
        row.status === 'closed' || row.status === 'finished'
          ? 0
          : typeof realTimeCount === 'number' && realTimeCount > 0
            ? realTimeCount
            : (row.playerCount ?? 0),
      createdAt: row.createdAt,
    };
  }

  toLeaderboardEntryResponse(entry: InstanceLeaderboardEntry): InstanceLeaderboardEntryDto {
    return {
      rank: entry.rank,
      instancePlayerId: entry.instancePlayerId,
      userId: entry.userId,
      username: entry.username,
      displayName: entry.displayName,
      avatarUrl: entry.avatarUrl,
      isVip: Boolean(entry.isVip),
      status: entry.status as QuizInstancePlayerStatus,
      scorePercent: entry.scorePercent,
      correctCount: entry.correctCount,
      answeredCount: entry.answeredCount ?? 0,
      timeTakenMs: entry.timeTakenMs,
    };
  }

  toInstancePlayerResponse(player: InstancePlayerWithProfile): InstancePlayerResponseDto {
    return {
      instancePlayerId: player.instancePlayerId,
      instanceId: player.instanceId,
      userId: player.userId,
      username: player.username,
      displayName: player.displayName,
      avatarUrl: player.avatarUrl,
      isVip: Boolean(player.isVip),
      status: player.status as QuizInstancePlayerStatus,
      attemptId: player.attemptId,
      joinedAt: player.joinedAt,
    };
  }
}
