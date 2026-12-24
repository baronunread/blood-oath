local c = {}; for l in io.lines("/tmp/cookies") do c[#c+1] = l end
request = function() local i = math.random(#c); return wrk.format("POST", nil, { Origin = "http://localhost:3000", ["Content-Type"] = "application/json", Cookie = c[i] }, '{"email":"user' .. (i-1) .. '@example.com","password":"correct horse battery"}') end
