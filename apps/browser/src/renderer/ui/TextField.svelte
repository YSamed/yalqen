<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';

  let {
    value = $bindable(''),
    invalid = false,
    class: className,
    ...rest
  }: Omit<HTMLInputAttributes, 'size' | 'value'> & {
    value?: string;
    invalid?: boolean;
  } = $props();
</script>

<input bind:value class={['field', invalid && 'invalid', className]} aria-invalid={invalid} {...rest} />
