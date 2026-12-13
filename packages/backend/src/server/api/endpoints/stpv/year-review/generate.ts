/*
 * SPDX-FileCopyrightText: Linca
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { QueueService } from '@/core/QueueService.js';
import { YearReviewService } from '@/core/YearReviewService.js';

export const meta = {
	tags: ['stpv'],

	requireCredential: true,
	kind: 'write:account',

	res: {
		type: 'object',
		properties: {
			targetYear: { type: 'integer', optional: false },
		},
		required: ['targetYear'],
	},

	errors: {
		// 活动窗口：只有 12 月和 1 月能生成，其它月份直接拒绝
		closed: {
			message: 'Year review can only be generated in December and January.',
			code: 'YEAR_REVIEW_CLOSED',
			id: '2b7e5d94-1a3c-4f88-b0d6-7e5c4a91f328',
		},

		// 这个冷却只看「48 小时内有没有**生成成功**的结果」，
		// 失败的任务不会写结果行，所以失败不会消耗掉这次机会。
		cooldown: {
			message: 'A review for this year was already generated in the last 48 hours.',
			code: 'YEAR_REVIEW_COOLDOWN',
			id: '8c1d4f36-5e7a-42b9-b0d2-6a3f9e5c1d84',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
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

			// 2 月到 11 月不接受生成请求
			if (month !== 12 && month !== 1) {
				throw new ApiError({ ...meta.errors.closed, httpStatusCode: 400 });
			}

			const cooldown = await this.yearReviewService.getCooldownRemainingMs(me.id, targetYear);
			if (cooldown > 0) {
				throw new ApiError({ ...meta.errors.cooldown, httpStatusCode: 429 }, { remainingMs: cooldown });
			}

			await this.queueService.createYearReviewJob(me.id, targetYear, ps.tzOffset);

			return { targetYear };
		});
	}
}
