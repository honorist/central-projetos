// Fecha o Outlook que a coleta abriu em segundo plano (sem janela), mas só se ninguém
// abriu uma janela dele nesse meio tempo (Explorers = janelas principais, Inspectors =
// emails abertos). Chamado pelo outlook-coletar.mjs quando o Outlook estava fechado.
// Uso: cscript //nologo //E:JScript outlook-fechar.js
// só chamado com o OUTLOOK.EXE rodando; o Outlook tem uma instância só, então o
// ActiveXObject se liga à que já existe (GetObject nem sempre acha a aberta sem janela)
var app = null;
try { app = GetObject('', 'Outlook.Application'); } catch (e) { app = null; }
if (!app) { try { app = new ActiveXObject('Outlook.Application'); } catch (e) { app = null; } }
if (!app) { WScript.StdOut.Write('nao achei o Outlook'); WScript.Quit(0); }
var janelas = 0;
try { janelas = app.Explorers.Count + app.Inspectors.Count; } catch (e) { janelas = 1; }
if (janelas > 0) { WScript.StdOut.Write('mantido (ha janela aberta)'); WScript.Quit(0); }
try { app.Quit(); WScript.StdOut.Write('fechado'); } catch (e) { WScript.StdOut.Write('nao fechou: ' + e.message); }
