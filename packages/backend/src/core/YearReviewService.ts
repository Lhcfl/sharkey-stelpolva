/*
 * SPDX-FileCopyrightText: Linca
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { IdService } from '@/core/IdService.js';
import { bindThis } from '@/decorators.js';
import { CacheManagementService, type ManagedRedisKVCache } from '@/global/CacheManagementService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import type { Packed } from '@/misc/json-schema.js';
import type { NotesRepository, UsersRepository } from '@/models/_.js';

// ---------------------------------------------------------------------------
// 数据结构（= stpv/year-review/show 的 data 字段）
// ---------------------------------------------------------------------------

// 里面的人 / 帖子直接用 Misskey 已有的打包类型，不另外定义（也不要在接口的 meta.res 里重抄一遍 schema）
export type YearReviewUser = Packed<'UserLite'>;
export type YearReviewNote = Packed<'Note'>;

export type HourPeriod = 'morning' | 'afternoon' | 'evening' | 'night';

/** Redis 里存的东西：生成时间（算冷却用）+ 整份结果 */
export type YearReviewCacheEntry = {
	generatedAt: number;
	data: YearReviewData;
};

export type YearReviewData = {
	year: number;
	period: {
		start: string;
		end: string;
		generatedAt: string;
		tzOffset: number;
	};
	totals: {
		notes: number;
		originalNotes: number;
		chars: number;
		receivedReactions: number;
		sentReactions: number;
		withFiles: number;
		withPolls: number;
		withCw: number;
		longestStreak: number;
		instances: number;
	};
	/** 统计区间内每一天的发帖数（0 也算），date 是 YYYY-MM-DD */
	activity: {
		days: { date: string; count: number }[];
	};
	/**
	 * 一天按 6 小时切片：早上 5–10、下午 11–16、晚上 17–22、深夜 23–4（跨午夜）。
	 */
	hours: {
		counts: Record<HourPeriod, number>;
		total: number;
		/** 占比最大的那一段，平手时按 morning → night 的顺序取前一个 */
		peak: HourPeriod;
	};
	hot: {
		mostRenoted: { note: YearReviewNote; count: number } | null;
		mostReacted: { note: YearReviewNote; count: number } | null;
	};
	emojis: { reaction: string; count: number }[];
	people: { user: YearReviewUser; replies: number; isNew: boolean }[];
};

@Injectable()
export class YearReviewService {
	private readonly cache: ManagedRedisKVCache<YearReviewCacheEntry>;

	constructor(
		@Inject(DI.db)
		private readonly db: DataSource,

		@Inject(DI.notesRepository)
		private readonly notesRepository: NotesRepository,

		@Inject(DI.usersRepository)
		private readonly usersRepository: UsersRepository,

		private readonly noteEntityService: NoteEntityService,
		private readonly userEntityService: UserEntityService,

		private readonly idService: IdService,

		cacheManagementService: CacheManagementService,
	) {
		// 结果不是非存不可的东西，放 Redis 就够了，不需要建表。
		// 7 天跟仓库其它地方保持一致（最长的 lifetime 也就一周）；
		// 不要写超过 24.8 天的值（2^31 毫秒），那个数超出 int32，以后要是被接到计时器上会直接变成「立即过期」。
		// 过期后页面会显示「还没生成」，用户可以重新生成（此时冷却早过了）。
		this.cache = cacheManagementService.createRedisKVCache<YearReviewCacheEntry>('stpvYearReview', {
			lifetime: 1000 * 60 * 60 * 24 * 7, // 7d
			memoryCacheLifetime: 1000 * 60 * 10, // 10m
			fetcher: () => { throw new Error('stpvYearReview cache should never fetch'); },
			toRedisConverter: (value) => JSON.stringify(value),
			fromRedisConverter: (value) => JSON.parse(value),
		});
	}

	/**
	 * 计算一个用户的某一年。
	 *
	 * 统计区间是一个**半开区间** `[startId, endId)`：因为 aidx 的 8 位 base36 前缀就是时间，
	 * 所以可以直接拿 id 走主键索引过滤，不需要 `createdAt`。
	 * 时间边界按调用方给的 `tzOffset`（小时，可为小数）切，这样「自然年」对得上用户所在时区。
	 */
	@bindThis
	public async build(userId: string, targetYear: number, tzOffset: number, now = new Date()): Promise<YearReviewData> {
		const startMs = Date.UTC(targetYear, 0, 1) - tzOffset * 3600_000;
		const yearEndMs = Date.UTC(targetYear + 1, 0, 1) - tzOffset * 3600_000;
		const endMs = Math.min(now.getTime(), yearEndMs);

		const startId = this.idService.gen(startMs);
		const endId = this.idService.gen(endMs);

		const p = [userId, startId, endId] as const;

		const [totalsRow] = await this.db.query(`
			SELECT
				count(*)::int AS notes,
				count(*) FILTER (WHERE "renoteId" IS NULL)::int AS "originalNotes",
				coalesce(sum(length(coalesce("text", ''))), 0)::bigint AS chars,
				count(*) FILTER (WHERE coalesce(array_length("fileIds", 1), 0) > 0)::int AS "withFiles",
				count(*) FILTER (WHERE "hasPoll")::int AS "withPolls",
				count(*) FILTER (WHERE "cw" IS NOT NULL)::int AS "withCw"
			FROM "note"
			WHERE "userId" = $1 AND "id" >= $2 AND "id" < $3
		`, p);

		const [receivedRow] = await this.db.query(`
			SELECT count(*)::int AS c
			FROM "note_reaction" r
			JOIN "note" n ON n."id" = r."noteId"
			WHERE n."userId" = $1 AND n."id" >= $2 AND n."id" < $3
		`, p);

		const [sentRow] = await this.db.query(`
			SELECT count(*)::int AS c
			FROM "note_reaction"
			WHERE "userId" = $1 AND "id" >= $2 AND "id" < $3
		`, p);

		const [instancesRow] = await this.db.query(`
			SELECT count(DISTINCT coalesce(u."host", ''))::int AS c
			FROM "note_reaction" r
			JOIN "note" n ON n."id" = r."noteId"
			JOIN "user" u ON u."id" = r."userId"
			WHERE n."userId" = $1 AND n."id" >= $2 AND n."id" < $3
		`, p);

		// note 表里没有 `createdAt` 列（id 本身就是时间戳），所以按天/按小时分组只能在应用层做：
		// 把这年的 id 拉回来，用 IdService.parse() 解出时间再分桶。
		const idRows: { id: string; }[] = await this.db.query(`
			SELECT "id" FROM "note"
			WHERE "userId" = $1 AND "id" >= $2 AND "id" < $3
		`, p);

		const dayCounts = new Map<string, number>();
		const hourCounts = new Array<number>(24).fill(0);
		for (const row of idRows) {
			const local = this.idService.parse(row.id).date.getTime() + tzOffset * 3600_000;
			const d = new Date(local);
			const date = `${d.getUTCFullYear()}-${`${d.getUTCMonth() + 1}`.padStart(2, '0')}-${`${d.getUTCDate()}`.padStart(2, '0')}`;
			dayCounts.set(date, (dayCounts.get(date) ?? 0) + 1);
			hourCounts[d.getUTCHours()]++;
		}

		// 只要 id：具体内容交给 NoteEntityService 打包，不用自己拼一个「假 Note」
		const [mostRenotedRow] = await this.db.query(`
			SELECT n."id"
			FROM "note" n
			WHERE n."userId" = $1 AND n."id" >= $2 AND n."id" < $3
			ORDER BY n."renoteCount" DESC, n."id" DESC
			LIMIT 1
		`, p);

		const [mostReactedRow] = await this.db.query(`
			SELECT n."id"
			FROM "note" n
			WHERE n."userId" = $1 AND n."id" >= $2 AND n."id" < $3
			ORDER BY (SELECT coalesce(sum(value::int), 0) FROM jsonb_each_text(n."reactions")) DESC, n."id" DESC
			LIMIT 1
		`, p);

		const emojiRows: { reaction: string; count: number; }[] = await this.db.query(`
			SELECT "reaction", count(*)::int AS count
			FROM "note_reaction"
			WHERE "userId" = $1 AND "id" >= $2 AND "id" < $3
			GROUP BY "reaction"
			ORDER BY count DESC
			LIMIT 6
		`, p);

		// --- 关系层：回复（双向）权重 2，反应（双向）权重 1 ---
		const [repliesGiven, repliesGot, reactionsGiven, reactionsGot] = await Promise.all([
			this.db.query(`SELECT p."userId" AS uid, count(*)::int AS c FROM "note" n JOIN "note" p ON p."id" = n."replyId" WHERE n."userId" = $1 AND n."id" >= $2 AND n."id" < $3 AND p."userId" <> $1 GROUP BY 1`, p),
			this.db.query(`SELECT n."userId" AS uid, count(*)::int AS c FROM "note" n JOIN "note" p ON p."id" = n."replyId" WHERE p."userId" = $1 AND n."id" >= $2 AND n."id" < $3 AND n."userId" <> $1 GROUP BY 1`, p),
			this.db.query(`SELECT no."userId" AS uid, count(*)::int AS c FROM "note_reaction" r JOIN "note" no ON no."id" = r."noteId" WHERE r."userId" = $1 AND r."id" >= $2 AND r."id" < $3 AND no."userId" <> $1 GROUP BY 1`, p),
			this.db.query(`SELECT r."userId" AS uid, count(*)::int AS c FROM "note_reaction" r JOIN "note" no ON no."id" = r."noteId" WHERE no."userId" = $1 AND no."id" >= $2 AND no."id" < $3 AND r."userId" <> $1 GROUP BY 1`, p),
		] as const);

		const scores = new Map<string, { replies: number; reactions: number; }>();
		const bump = (rows: { uid: string; c: number; }[], key: 'replies' | 'reactions') => {
			for (const row of rows) {
				const entry = scores.get(row.uid) ?? { replies: 0, reactions: 0 };
				entry[key] += Number(row.c);
				scores.set(row.uid, entry);
			}
		};
		bump(repliesGiven, 'replies');
		bump(repliesGot, 'replies');
		bump(reactionsGiven, 'reactions');
		bump(reactionsGot, 'reactions');

		const topPeople = [...scores.entries()]
			.map(([uid, s]) => ({ uid, score: s.replies * 2 + s.reactions, replies: s.replies }))
			.filter(x => x.score > 0)
			.sort((a, b) => b.score - a.score)
			.slice(0, 3);

		// --- 组装 ---
		const hotIds = [mostRenotedRow?.id, mostReactedRow?.id].filter((x): x is string => x != null);
		const hotContracts = hotIds.length > 0
			? await this.noteEntityService.packMany(await this.notesRepository.findBy({ id: In(hotIds) }), null)
			: [];
		const packedNotes = new Map(hotContracts.map(n => [n.id, n]));

		const mostRenotedNote = mostRenotedRow == null ? null : packedNotes.get(mostRenotedRow.id) ?? null;
		const mostReactedNote = mostReactedRow == null ? null : packedNotes.get(mostReactedRow.id) ?? null;

		// 6 小时一段，分界点是 5 / 11 / 17 / 23；深夜跨午夜
		const hourPeriods: Record<HourPeriod, number> = {
			morning: 0,
			afternoon: 0,
			evening: 0,
			night: 0,
		};
		for (let h = 0; h < 24; h++) {
			const c = hourCounts[h];
			if (h >= 5 && h < 11) hourPeriods.morning += c;
			else if (h >= 11 && h < 17) hourPeriods.afternoon += c;
			else if (h >= 17 && h < 23) hourPeriods.evening += c;
			else hourPeriods.night += c;
		}

		const hourOrder: HourPeriod[] = ['morning', 'afternoon', 'evening', 'night'];
		const peak = hourOrder.reduce((best, key) => hourPeriods[key] > hourPeriods[best] ? key : best, hourOrder[0]);
		const peopleUsers = await this.fetchUsers(topPeople.map(x => x.uid));		const newFollows = topPeople.length > 0
			? new Set<string>((await this.db.query(
				`SELECT "followeeId" FROM "following" WHERE "followerId" = $1 AND "id" >= $2 AND "followeeId" = ANY($3::varchar[])`,
				[userId, startId, topPeople.map(x => x.uid)],
			)).map((r: { followeeId: string; }) => r.followeeId))
			: new Set<string>();

		const people = topPeople
			.map(x => {
				const user = peopleUsers.get(x.uid);
				if (user == null) return null;
				return { user, replies: x.replies, isNew: newFollows.has(x.uid) };
			})
			.filter((x): x is { user: YearReviewUser; replies: number; isNew: boolean; } => x != null);

		// 补齐没有发帖的日子（热图要连续的 365/366 格）
		const days: { date: string; count: number; }[] = [];
		for (let t = startMs; t < endMs; t += 24 * 3600_000) {
			const local = new Date(t + tzOffset * 3600_000);
			const date = `${local.getUTCFullYear()}-${`${local.getUTCMonth() + 1}`.padStart(2, '0')}-${`${local.getUTCDate()}`.padStart(2, '0')}`;
			days.push({ date, count: dayCounts.get(date) ?? 0 });
		}

		let longestStreak = 0;
		let streak = 0;
		for (const d of days) {
			if (d.count > 0) {
				streak++;
				longestStreak = Math.max(longestStreak, streak);
			} else {
				streak = 0;
			}
		}

		return {
			year: targetYear,
			period: {
				start: new Date(startMs).toISOString(),
				end: new Date(endMs).toISOString(),
				generatedAt: now.toISOString(),
				tzOffset,
			},
			totals: {
				notes: Number(totalsRow.notes),
				originalNotes: Number(totalsRow.originalNotes),
				chars: Number(totalsRow.chars),
				receivedReactions: Number(receivedRow?.c ?? 0),
				sentReactions: Number(sentRow?.c ?? 0),
				withFiles: Number(totalsRow.withFiles),
				withPolls: Number(totalsRow.withPolls),
				withCw: Number(totalsRow.withCw),
				longestStreak,
				instances: Number(instancesRow?.c ?? 0),
			},
			activity: { days },
			hours: {
				counts: hourPeriods,
				total: Number(totalsRow.notes),
				peak,
			},
			// 一个转发/反应都没有的时候不给卡片，否则会显示「被转发最多 · 0 次」
			hot: {
				mostRenoted: mostRenotedNote == null || mostRenotedNote.renoteCount <= 0
					? null
					: { note: mostRenotedNote, count: mostRenotedNote.renoteCount },
				mostReacted: mostReactedNote == null
					? null
					: (() => {
						const count = Object.values(mostReactedNote.reactions).reduce((a, b) => a + b, 0);
						return count <= 0 ? null : { note: mostReactedNote, count };
					})(),
			},
			emojis: emojiRows.map(r => ({ reaction: r.reaction, count: Number(r.count) })),
			people,
		};
	}

	private async fetchUsers(ids: string[]): Promise<Map<string, YearReviewUser>> {
		if (ids.length === 0) return new Map();
		const users = await this.usersRepository.findBy({ id: In(ids) });
		const packed = await this.userEntityService.packMany(users, null);
		return new Map(packed.map(u => [u.id, u]));
	}

	// -------------------------------------------------------------------------
	// 持久化
	// -------------------------------------------------------------------------

	/** 取最新的那份结果（同一年重算会插新行） */
	@bindThis
	public async getLatest(userId: string, targetYear: number): Promise<{ data: YearReviewData; createdAt: Date; } | null> {
		const entry = await this.cache.get(this.cacheKey(userId, targetYear));
		if (entry == null) return null;

		return {
			data: entry.data,
			createdAt: new Date(entry.generatedAt),
		};
	}

	@bindThis
	public async save(userId: string, targetYear: number, data: YearReviewData): Promise<void> {
		await this.cache.set(this.cacheKey(userId, targetYear), {
			generatedAt: Date.now(),
			data,
		});
	}

	/**
	 * 48 小时冷却：以「有没有 48 小时内生成成功的结果」为准。
	 *
	 * 这样**失败的生成不会消耗掉窗口** —— 失败时不写缓存，用户可以直接重试。
	 * 队列里正在跑的那份由 jobId 去重挡住，不需要额外记录。
	 */
	@bindThis
	public async getCooldownRemainingMs(userId: string, targetYear: number, now = Date.now()): Promise<number> {
		const entry = await this.cache.get(this.cacheKey(userId, targetYear));
		if (entry == null) return 0;

		const remaining = entry.generatedAt + 48 * 3600_000 - now;
		return remaining > 0 ? remaining : 0;
	}

	@bindThis
	private cacheKey(userId: string, targetYear: number): string {
		return `${userId}:${targetYear}`;
	}
}
