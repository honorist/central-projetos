// Outlook em "Trabalhar Offline" não recebe nada: de 27/11 a 02/12/2026 a caixa ficou parada em 27/11, a coleta do
// Outlook regravava os mesmos e-mails sem aviso e a renovação do sistema de demandas esperava um código que nunca chegava.
// Este script confere e, se estiver offline, liga de novo (o mesmo botão "Trabalhar Offline" da guia Enviar/Receber).
// Uso: cscript //nologo //E:JScript outlook-online.js   -> uma linha JSON {"ok":true,"offline":false,"religou":true}
var saida;
try {
  var o = new ActiveXObject("Outlook.Application");
  var ns = o.Session;
  var antes = !!ns.Offline, religou = false, erro = "";
  if (antes) {
    try {
      var ex = o.ActiveExplorer();
      if (!ex) ex = ns.GetDefaultFolder(6).GetExplorer();
      ex.CommandBars.ExecuteMso("ToggleOnline");
      // espera ligar (até 60 s)
      for (var i = 0; i < 30 && ns.Offline; i++) WScript.Sleep(2000);
      religou = !ns.Offline;
    } catch (e) { erro = e.message || String(e); }
  }
  saida = '{"ok":true,"offline":' + (!!ns.Offline) + ',"estavaOffline":' + antes + ',"religou":' + religou + ',"modo":' + ns.ExchangeConnectionMode + (erro ? ',"erro":"' + erro.replace(/["\\]/g, "'") + '"' : "") + "}";
} catch (e) {
  saida = '{"ok":false,"erro":"' + String(e.message || e).replace(/["\\]/g, "'") + '"}';
}
WScript.StdOut.WriteLine(saida);
