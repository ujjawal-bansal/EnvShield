(module
  ;; 101 asks for payment 1. 202 asks for the first two orders. Zero finishes.
  (func (export "step") (param $index i32) (param $previous i32) (result i32)
    local.get $index
    i32.eqz
    if (result i32) i32.const 101
    else
      local.get $index
      i32.const 1
      i32.eq
      if (result i32) i32.const 202 else i32.const 0 end
    end))
