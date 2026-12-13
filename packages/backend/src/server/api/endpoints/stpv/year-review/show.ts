/*
 * SPDX-FileCopyrightText: Linca
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { YearReviewService } from '@/core/YearReviewService.js';
import { QueueService } from '@/core/QueueService.js';

/**
 * `data` 里的帖子和人直接复用 Misskey 已有的打包类型（`Note` / `UserLite`），
 * 所以这里用 ref 引用 `@/misc/json-schema.js` 里现成的 schema，不另外重写一份。
 * 前端类型由 `pnpm run build-misskey-js-with-types` 从这些 schema 生成。
 */
export const meta = {
	tags: ['stpv'],

	requireCredential: true,
	kind: 'read:account',

	res: {
		type: 'object',
		properties: {
			state: {
				type: 'string',
				enum: ['done', 'pending'],
				optional: false,
			},
			queued: {
				type: 'integer',
				optional: true,
			},
			data: {
				type: 'object',
				optional: true,
				properties: {
					year: { type: 'integer', optional: false },
					period: {
						type: 'object',
						optional: false,
						properties: {
							start: { type: 'string', optional: false },
							end: { type: 'string', optional: false },
							generatedAt: { type: 'string', optional: false },
							tzOffset: { type: 'number', optional: false },
						},
					},
					totals: {
						type: 'object',
						optional: false,
						properties: {
							notes: { type: 'integer', optional: false },
							originalNotes: { type: 'integer', optional: false },
							chars: { type: 'integer', optional: false },
							receivedReactions: { type: 'integer', optional: false },
							sentReactions: { type: 'integer', optional: false },
							withFiles: { type: 'integer', optional: false },
							withPolls: { type: 'integer', optional: false },
							withCw: { type: 'integer', optional: false },
							longestStreak: { type: 'integer', optional: false },
							instances: { type: 'integer', optional: false },
						},
					},
					activity: {
						type: 'object',
						optional: false,
						properties: {
							days: {
								type: 'array',
								optional: false,
								items: {
									type: 'object',
									optional: false,
									properties: {
										date: { type: 'string', optional: false },
										count: { type: 'integer', optional: false },
									},
								},
							},
						},
					},
					hours: {
						type: 'object',
						optional: false,
						properties: {
							counts: {
								type: 'object',
								optional: false,
								properties: {
									morning: { type: 'integer', optional: false },
									afternoon: { type: 'integer', optional: false },
									evening: { type: 'integer', optional: false },
									night: { type: 'integer', optional: false },
								},
							},
							total: { type: 'integer', optional: false },
							peak: { type: 'string', optional: false, enum: ['morning', 'afternoon', 'evening', 'night'] },
						},
					},
					hot: {
						type: 'object',
						optional: false,
						properties: {
							mostRenoted: {
								type: 'object',
								optional: false,
								nullable: true,
								properties: {
									note: { type: 'object', optional: false, ref: 'Note' },
									count: { type: 'integer', optional: false },
								},
							},
							mostReacted: {
								type: 'object',
								optional: false,
								nullable: true,
								properties: {
									note: { type: 'object', optional: false, ref: 'Note' },
									count: { type: 'integer', optional: false },
								},
							},
						},
					},
					emojis: {
						type: 'array',
						optional: false,
						items: {
							type: 'object',
							optional: false,
							properties: {
								reaction: { type: 'string', optional: false },
								count: { type: 'integer', optional: false },
							},
						},
					},
					people: {
						type: 'array',
						optional: false,
						items: {
							type: 'object',
							optional: false,
							properties: {
								replies: { type: 'integer', optional: false },
								isNew: { type: 'boolean', optional: false },
								user: { type: 'object', optional: false, ref: 'UserLite' },
							},
						},
					},
				},
			},
		},
		required: ['state'],
	},

	errors: {
		noYearReview: {
			message: 'No year review has been generated yet.',
			code: 'NO_YEAR_REVIEW',
			id: '3f4a0b1e-2c8d-4a55-9a1e-8b6f0d2c7e41',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		// 只用来算目标年份（12 月算今年、1 月算上一年），不参与统计边界
		tzOffset: { type: 'number', minimum: -12, maximum: 14, default: 8 },
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private readonly yearReviewService: YearReviewService,
		private readonly queueService: QueueService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const local = new Date(Date.now() + ps.tzOffset * 3600_000);
			const month = local.getUTCMonth() + 1;
			const targetYear = month === 12 ? local.getUTCFullYear() : local.getUTCFullYear() - 1;

			const row = await this.yearReviewService.getLatest(me.id, targetYear);

			// 语义：「display」。有就 200 返回，没有就 404，让客户端去调 generate。
			if (row == null) {
				// 队列里正在算的话，返回 pending 而不是 404，页面上就会显示「还在算」
				if (await this.queueService.hasPendingYearReviewJob(me.id, targetYear)) {
					return { state: 'pending' as const, queued: 0 };
				}

				throw new ApiError({ ...meta.errors.noYearReview, httpStatusCode: 404 });
			}

			return {
				state: 'done' as const,
				data: row.data as never,
			};
		});
	}
}
