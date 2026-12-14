<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';
  import Icon from './Icon.svelte';

  let {
    value = $bindable(''),
    ...rest
  }: Omit<HTMLInputAttributes, 'size' | 'value'> & {
    value?: string;
  } = $props();
</script>

<div class="search-field">
  <span class="search-icon"><Icon name="search" size={16} /></span>
  <input bind:value type="text" spellcheck="false" autocomplete="off" {...rest} />
</div>
