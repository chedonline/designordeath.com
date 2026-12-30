import sys
page, scene_js, scene = open(sys.argv[1]).read(), open(sys.argv[2]).read(), sys.argv[3]
hook = '<script src="js/engine.js"></script>'
assert hook in page and "</body>" in page
page = page.replace(hook, f'<script>window.SCENE = "{scene}";\n{scene_js}</script>\n  ' + hook)
print(page)
