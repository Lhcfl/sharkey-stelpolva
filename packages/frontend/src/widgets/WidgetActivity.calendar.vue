<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<svg viewBox="0 0 21 7">
	<rect
		v-for="record in records" class="day"
		width="1" height="1"
		:x="record.x" :y="record.date.weekday"
		rx="1" ry="1"
		fill="transparent"
	>
		<title>{{ record.date.year }}/{{ record.date.month + 1 }}/{{ record.date.day }}</title>
	</rect>
	<rect
		v-for="record in records" class="day"
		:width="record.v" :height="record.v"
		:x="record.x + ((1 - record.v) / 2)" :y="record.date.weekday + ((1 - record.v) / 2)"
		rx="1" ry="1"
		:fill="record.color"
		style="pointer-events: none;"
	/>
	<rect
		class="today"
		width="1" height="1"
		:x="records[0].x" :y="records[0].date.weekday"
		rx="1" ry="1"
		fill="none"
		stroke-width="0.1"
		stroke="#f73520"
	/>
</svg>
</template>

<script lang="ts" setup>
import { computed } from 'vue';

const props = defineProps<{
	activity: {
		total: number;
		notes: number;
		replies: number;
		renotes: number;
	}[];
}>();

const records = computed(() => {
	const peak = Math.max(...props.activity.map(d => d.notes + d.replies + d.renotes));
	const now = new Date();
	const year = now.getFullYear();
	const month = now.getMonth();
	const day = now.getDate();
	let x = 20;

	return props.activity.slice().map((d, i) => {
		const total = d.notes + d.replies + d.renotes;
		const date = new Date(year, month, day - i);
		const dateInfo = {
			year: date.getFullYear(),
			month: date.getMonth(),
			day: date.getDate(),
			weekday: date.getDay(),
		};

		let v = peak === 0 ? 0 : total / (peak / 2);
		if (v > 1) v = 1;
		const ch = dateInfo.weekday === 0 || dateInfo.weekday === 6 ? 275 : 170;
		const cs = v * 100;
		const cl = 15 + ((1 - v) * 80);
		const color = `hsl(${ch}, ${cs}%, ${cl}%)`;

		const record = { total, notes: d.notes, replies: d.replies, renotes: d.renotes, x, date: dateInfo, v, color };
		if (dateInfo.weekday === 0) x--;
		return record;
	});
});
</script>

<style lang="scss" scoped>
svg {
	display: block;
	padding: 16px;
	width: 100%;
	box-sizing: border-box;

	> rect {
		transform-origin: center;

		&.day {
			&:hover {
				fill: rgba(#000, 0.05);
			}
		}
	}
}
</style>
