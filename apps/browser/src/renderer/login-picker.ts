import './locale';
import { mount } from 'svelte';
import LoginPicker from './login-picker/LoginPicker.svelte';
import './app.css';

mount(LoginPicker, { target: document.getElementById('app')! });
