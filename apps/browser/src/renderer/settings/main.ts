import '../locale';
import { mount } from 'svelte';
import Settings from './Settings.svelte';
import '../app.css';

mount(Settings, { target: document.getElementById('app')! });
