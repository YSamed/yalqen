import './locale';
import { mount } from 'svelte';
import AutofillPicker from './autofill-picker/AutofillPicker.svelte';
import './app.css';

mount(AutofillPicker, { target: document.getElementById('app')! });
