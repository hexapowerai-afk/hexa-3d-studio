#!/bin/sh
# Gives every module URL a new ?v= so browsers fetch the new code after a deploy.
V=$(date +%Y%m%d%H%M)
sed -i -E "s#(from '\./[a-z0-9_-]+\.js)(\?v=[0-9]+)?'#\1?v=$V'#g; s#(import\('\./[a-z0-9_-]+\.js)(\?v=[0-9]+)?'\)#\1?v=$V')#g" js/*.js
sed -i -E "s#js/app\.js(\?v=[0-9]+)?\"#js/app.js?v=$V\"#; s#css/app\.css(\?v=[0-9]+)?\"#css/app.css?v=$V\"#" index.html
echo "version $V"
