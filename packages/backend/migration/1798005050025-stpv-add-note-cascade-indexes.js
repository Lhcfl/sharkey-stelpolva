/*
 * SPDX-FileCopyrightText: Linca and other Sharkey contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isConcurrentIndexMigrationEnabled } from "./js/migration-config.js";

// note 上有多个 ON DELETE CASCADE 外键，但子表的外键列没有索引，
// 删一条 note 时 RI 触发器会顺序扫描整个子表（删除风暴时 CPU 直接打满）。
// 见 packages/backend/src/models/{NoteEdit,UserNotePining,LatestNote,NoteFavorite,PromoRead}.ts
const indexes = [
	{ name: 'IDX_stpvpatch_note_edit_userId', table: 'note_edit', column: '"userId"' },
	{ name: 'IDX_stpvpatch_note_edit_renoteId', table: 'note_edit', column: '"renoteId"' },
	{ name: 'IDX_stpvpatch_note_edit_replyId', table: 'note_edit', column: '"replyId"' },
	{ name: 'IDX_stpvpatch_user_note_pining_noteId', table: 'user_note_pining', column: '"noteId"' },
	{ name: 'IDX_stpvpatch_latest_note_noteId', table: 'latest_note', column: 'note_id' },
	{ name: 'IDX_stpvpatch_note_favorite_noteId', table: 'note_favorite', column: '"noteId"' },
	{ name: 'IDX_stpvpatch_promo_read_noteId', table: 'promo_read', column: '"noteId"' },
];

export class StpvAddNoteCascadeIndexes1798005050025 {
	name = 'StpvAddNoteCascadeIndexes1798005050025';
	transaction = isConcurrentIndexMigrationEnabled() ? false : undefined;

	async up(queryRunner) {
		const concurrently = isConcurrentIndexMigrationEnabled();
		for (const index of indexes) {
			if (concurrently) {
				const existing = await queryRunner.query(
					`SELECT i.indisvalid FROM pg_index i INNER JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname = $1`,
					[index.name],
				);
				if (existing.length > 0 && existing[0].indisvalid === true) continue;
				// 上一次 CONCURRENTLY 失败留下的 invalid 索引先清掉再重建
				await queryRunner.query(`DROP INDEX IF EXISTS "${index.name}"`);
				await queryRunner.query(`CREATE INDEX CONCURRENTLY "${index.name}" ON "${index.table}" (${index.column})`);
			} else {
				await queryRunner.query(`CREATE INDEX IF NOT EXISTS "${index.name}" ON "${index.table}" (${index.column})`);
			}
		}
	}

	async down(queryRunner) {
		for (const index of [...indexes].reverse()) {
			await queryRunner.query(`DROP INDEX IF EXISTS "${index.name}"`);
		}
	}
}
