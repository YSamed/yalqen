import '../locale';
import { mount } from 'svelte';
import WhatsNew from './WhatsNew.svelte';
import '../app.css';

mount(WhatsNew, { target: document.getElementById('app')! });
