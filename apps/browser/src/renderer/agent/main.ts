import '../locale';
import { mount } from 'svelte';
import FloatingChat from './FloatingChat.svelte';
import '../app.css';

mount(FloatingChat, { target: document.getElementById('app')! });
