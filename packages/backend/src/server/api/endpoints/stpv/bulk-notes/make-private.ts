/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { NoteDeleteService, STPV_BULK_NOTE_LIMIT } from '@/core/NoteDeleteService.js';
import { QueueService } from '@/core/QueueService.js';
import { ApiError } from '../../../error.js';

export const meta = {
	tags: ['stpv'],

	requireCredential: true,

	kind: 'write:notes',

	limit: {
		duration: ms('1hour'),
		max: 1,
		minInterval: ms('1hour'),
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			count: { type: 'integer', optional: false, nullable: false },
		},
		required: ['count'],
	},

	errors: {
		tooManyNotes: {
			message: `You can't make more than ${STPV_BULK_NOTE_LIMIT} notes private at once.`,
			code: 'TOO_MANY_NOTES',
			id: 'c61acfd1-6efa-409e-a6d7-3424a3c8c150',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		untilDate: { type: 'integer' },
		sinceDate: { type: 'integer' },
	},
	required: ['untilDate', 'sinceDate'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private noteDeleteService: NoteDeleteService,
		private queueService: QueueService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (ps.sinceDate >= ps.untilDate) return { count: 0 };

			const count = await this.noteDeleteService.stpvBulkAction({ user: me, sinceDate: ps.sinceDate, untilDate: ps.untilDate, action: 'makePrivate', dryRun: true });
			if (count === 0) return { count: 0 };
			if (count > STPV_BULK_NOTE_LIMIT) throw new ApiError(meta.errors.tooManyNotes);

			await this.queueService.createStpvBulkNotesJob('makePrivate', me.id, ps.sinceDate, ps.untilDate);
			return { count };
		});
	}
}
