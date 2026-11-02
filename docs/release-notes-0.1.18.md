# onscope 0.1.18 release notes

- **เปิด session and ไปอนุมัติใน session switch to the worker.** The pane reads the worker's cmux workspace and surface from its process environment and switches cmux there. Before, it only copied the worker's name, so a press looked like it did nothing. Outside cmux it still copies the name and says so.
