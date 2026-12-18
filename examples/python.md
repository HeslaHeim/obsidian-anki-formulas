# Python 速记

### enumerate

**用法**

`enumerate(items, start=1)` 一边遍历，一边给元素编号。

**示例**

```python
names = ["红", "绿", "蓝"]
for i, name in enumerate(names, start=1):
    print(i, name)  # 从 1 开始
```

**笔记**

省略 `start` 时从 `0` 开始。

### 迭代器和列表有什么区别？

**要点**

列表保存数据，迭代器按需返回元素。

**说明**

- 列表可以反复遍历，支持按索引访问。
- 迭代器取完就耗尽了。需要再次遍历时，可以重新创建迭代器。
