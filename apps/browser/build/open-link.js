/* global WScript, ActiveXObject */
// Windows opens http and https links through this script, run by wscript.exe, instead of starting Yalqen.exe itself.
// Some programs refuse to start an unsigned executable: BattlEye blocks Yalqen.exe when a game opens a link. They do
// start wscript.exe, which Windows signs, and Yalqen is then started from here.
//
// The link reaches Yalqen as one quoted argument, never through a shell. Anything but a plain http(s) address is
// dropped, so a link cannot add a switch or a command. The script sits in resources/, next to the executable's folder.
var args = WScript.Arguments;
if (args.length === 1) {
  var target = args(0);
  if (/^https?:\/\/[^\s"]+$/i.test(target)) {
    var files = new ActiveXObject('Scripting.FileSystemObject');
    var folder = files.GetParentFolderName(files.GetParentFolderName(WScript.ScriptFullName));
    var yalqen = files.BuildPath(folder, 'Yalqen.exe');
    new ActiveXObject('Shell.Application').ShellExecute(yalqen, '"' + target + '"', '', 'open', 1);
  }
}
