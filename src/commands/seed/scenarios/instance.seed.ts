import { and, eq } from 'drizzle-orm';
import {
  logger,
  recorder,
  type InstanceSeed,
  type SeedContext,
  type SeedDomain,
  type SeedSummary,
  type SeedTx,
} from '../infrastructure';
import { SeedLookup } from '../shared/seed-lookup';
import { quizInstancePlayers, quizInstances } from '@/core/database/schema';

const INSTANCE_SEEDS: readonly InstanceSeed[] = [
  {
    quizSlug: 'javascript-fundamentals',
    versionNumber: 1,
    hostUsername: 'content_author',
    status: 'open',
    maxPlayers: 10,
  },
  {
    quizSlug: 'system-design-v2',
    versionNumber: 2,
    hostUsername: 'admin_master',
    status: 'running',
    maxPlayers: 20,
  },
];

export { INSTANCE_SEEDS };

export const createInstanceDomain = (): SeedDomain => ({
  domain: 'quiz_instances',
  run: async (tx: SeedTx, ctx: SeedContext): Promise<SeedSummary[]> => {
    const lookup = new SeedLookup(tx);
    const summaries: SeedSummary[] = [];

    for (const instance of INSTANCE_SEEDS) {
      const hostUserId = await lookup.userIdByUsername(instance.hostUsername);
      const quizVersionId = await lookup.quizVersionIdBySlugAndNumber(
        instance.quizSlug,
        instance.versionNumber,
      );

      const domainKey = `instance:${instance.quizSlug}:v${instance.versionNumber}`;

      if (!quizVersionId) {
        logger.warn(
          `Instance seed: quiz version not found for "${instance.quizSlug}" v${instance.versionNumber}`,
        );
        summaries.push({ domain: domainKey, inserted: 0, updated: 0, skipped: 1 });
        continue;
      }

      const [existing] = await tx
        .select({
          instanceId: quizInstances.instanceId,
          startedAt: quizInstances.startedAt,
          createdAt: quizInstances.createdAt,
          updatedAt: quizInstances.updatedAt,
        })
        .from(quizInstances)
        .where(
          and(
            eq(quizInstances.quizVersionId, quizVersionId),
            eq(quizInstances.hostUserId, hostUserId),
            eq(quizInstances.status, instance.status),
          ),
        )
        .limit(1);

      if (existing) {
        logger.info(
          `Skipped existing instance for "${instance.quizSlug}" v${instance.versionNumber} hosted by ${instance.hostUsername}`,
        );

        recorder.record({
          kind: 'Quiz Instances',
          id: `${instance.quizSlug}:v${instance.versionNumber}`,
          fields: {
            quizSlug: instance.quizSlug,
            version: String(instance.versionNumber),
            host: instance.hostUsername,
            status: instance.status,
            maxPlayers: String(instance.maxPlayers ?? ''),
          },
          details: {
            instanceId: existing.instanceId,
            quizVersionId,
            quizSlug: instance.quizSlug,
            hostUserId,
            hostUsername: instance.hostUsername,
            maxPlayers: instance.maxPlayers,
            status: instance.status,
            startedAt: existing.startedAt,
            createdAt: existing.createdAt,
            updatedAt: existing.updatedAt,
          },
        });
        summaries.push({ domain: domainKey, inserted: 0, updated: 0, skipped: 1 });
        continue;
      }

      const startedAt = instance.status === 'running' ? ctx.nowIso : null;

      const [created] = await tx
        .insert(quizInstances)
        .values({
          quizVersionId,
          hostUserId,
          maxPlayers: instance.maxPlayers,
          status: instance.status,
          startedAt,
          createdAt: ctx.nowIso,
          updatedAt: ctx.nowIso,
        })
        .returning({
          instanceId: quizInstances.instanceId,
          quizVersionId: quizInstances.quizVersionId,
          hostUserId: quizInstances.hostUserId,
          status: quizInstances.status,
          startedAt: quizInstances.startedAt,
          createdAt: quizInstances.createdAt,
          updatedAt: quizInstances.updatedAt,
        });

      logger.info(
        `Created instance for "${instance.quizSlug}" v${instance.versionNumber} (${instance.status}) hosted by ${instance.hostUsername}`,
      );

      if (instance.status === 'open' || instance.status === 'running') {
        const learnerUserId = await lookup.userIdByUsername('learner_user');
        const powerUserId = await lookup.userIdByUsername('power_user');
        const playerStatus =
          instance.status === 'running' ? ('playing' as const) : ('joined' as const);

        const playersToSeed = [
          { userId: hostUserId, status: playerStatus },
          { userId: learnerUserId, status: playerStatus },
          { userId: powerUserId, status: playerStatus },
        ];

        await tx
          .insert(quizInstancePlayers)
          .values(
            playersToSeed.map((p) => ({
              instanceId: created.instanceId,
              userId: p.userId,
              status: p.status,
              joinedAt: ctx.nowIso,
            })),
          )
          .onConflictDoNothing();

        logger.info(
          `Added ${playersToSeed.length} ${playerStatus} players to instance "${created.instanceId}"`,
        );
      }

      recorder.record({
        kind: 'Quiz Instances',
        id: `${instance.quizSlug}:v${instance.versionNumber}`,
        fields: {
          quizSlug: instance.quizSlug,
          version: String(instance.versionNumber),
          host: instance.hostUsername,
          status: instance.status,
          maxPlayers: String(instance.maxPlayers ?? ''),
        },
        details: {
          instanceId: created.instanceId,
          quizVersionId: created.quizVersionId,
          quizSlug: instance.quizSlug,
          hostUserId: created.hostUserId,
          hostUsername: instance.hostUsername,
          maxPlayers: instance.maxPlayers,
          status: created.status,
          startedAt: created.startedAt,
          createdAt: created.createdAt,
          updatedAt: created.updatedAt,
        },
      });
      summaries.push({ domain: domainKey, inserted: 1, updated: 0, skipped: 0 });
    }

    return summaries;
  },
});
