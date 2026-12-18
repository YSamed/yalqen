import './locale';
import { mount } from 'svelte';
import WhatsNew from './whats-new/WhatsNew.svelte';
import './app.css';

mount(WhatsNew, { target: document.getElementById('app')! });
