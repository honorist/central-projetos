' Roda um script da Central sem abrir janela (as tarefas agendadas do Windows usam este).
' Uso: wscript sem-janela.vbs <script.mjs>
' O node vai pelo caminho completo (o PATH do Agendador pode ser outro), a pasta de trabalho e a
' raiz da Central e a saida fica em %TEMP%\central-entrada\tarefa-<script>.log (antes se perdia).
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
pasta = fso.GetParentFolderName(WScript.ScriptFullName)
node = sh.ExpandEnvironmentStrings("%ProgramFiles%\nodejs\node.exe")
If Not fso.FileExists(node) Then node = "node"
logs = sh.ExpandEnvironmentStrings("%TEMP%\central-entrada")
If Not fso.FolderExists(logs) Then fso.CreateFolder(logs)
nome = fso.GetBaseName(WScript.Arguments(0))
sh.CurrentDirectory = fso.GetParentFolderName(pasta)
sh.Run "cmd /c """"" & node & """ """ & fso.BuildPath(pasta, WScript.Arguments(0)) & """ >> """ & logs & "\tarefa-" & nome & ".log"" 2>&1""", 0, False
