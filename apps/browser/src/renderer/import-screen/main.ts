import '../locale';
import { mount } from 'svelte';
import ImportScreen from './ImportScreen.svelte';
import '../app.css';

mount(ImportScreen, { target: document.getElementById('app')! });
