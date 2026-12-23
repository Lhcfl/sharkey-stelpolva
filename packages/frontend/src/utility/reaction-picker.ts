/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { defineAsyncComponent, ref, watch } from 'vue';
import type { Ref } from 'vue';
import { popup } from '@/os.js';
import { prefer } from '@/preferences.js';

class ReactionPicker {
	private src: Ref<HTMLElement | undefined> = ref(undefined);
	private manualShowing = ref(false);
	private targetNote: Ref<Misskey.entities.Note | undefined> = ref(undefined);
	private onChosen?: (reaction: string) => void;
	private onClosed?: () => void;
	private isInited = false;

	constructor() {
		// nop
	}

	public async init() {
		if (this.isInited) return;
		const reactionsRef = ref<string[]>([]);

		watch([prefer.r.emojiPaletteForReaction, prefer.r.emojiPalettes], () => {
			reactionsRef.value = prefer.s.emojiPaletteForReaction == null ? prefer.s.emojiPalettes[0].emojis : prefer.s.emojiPalettes.find(palette => palette.id === prefer.s.emojiPaletteForReaction)?.emojis ?? [];
		}, {
			immediate: true,
		});

		await popup(defineAsyncComponent(() => import('@/components/MkEmojiPickerDialog2.vue')), {
			src: this.src,
			pinnedEmojis: reactionsRef,
			asReactionPicker: true,
			targetNote: this.targetNote,
			manualShowing: this.manualShowing,
		}, {
			done: reaction => {
				if (this.onChosen) this.onChosen(reaction);
			},
			close: () => {
				this.manualShowing.value = false;
			},
			closed: () => {
				this.src.value = undefined;
				if (this.onClosed) this.onClosed();
			},
		});

		this.isInited = true;
	}

	public show(src: HTMLElement | null, targetNote: Misskey.entities.Note | null, onChosen?: ReactionPicker['onChosen'], onClosed?: ReactionPicker['onClosed']) {
		this.src.value = src ?? undefined;
		this.targetNote.value = targetNote ?? undefined;
		this.manualShowing.value = true;
		this.onChosen = onChosen;
		this.onClosed = onClosed;
	}
}

export const reactionPicker = new ReactionPicker();
