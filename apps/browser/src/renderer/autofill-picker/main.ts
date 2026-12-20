import '../locale';
import { mount } from 'svelte';
import AutofillPicker from './AutofillPicker.svelte';
import '../app.css';

mount(AutofillPicker, { target: document.getElementById('app')! });
