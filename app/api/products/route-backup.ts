import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getVerifiedUser, getRole, requireAdmin, requireBusinessPartner } from "@/lib/sf-admin-auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const authorization = request.headers.get("authorization");
  let role: string | null = null;
  let userId: string | null = null;
  if (authorization?.startsWith("Bearer ")) {
    const auth = await getVerifiedUser(request);
    if (auth.user) { userId = auth.user.id; const profile = await getRole(userId); role = profile?.role || null; }
  }
  try {
    let query = supabaseAdmin.from("products").select("*").order("name", { ascending: true });
    if (role === "business_partner" && userId) query = query.eq("owner_id", userId) as any;
    const { data, error } = await query;
    if (error) return NextResponse.json({ success:false, error:"Unable to load products. Apply the latest database migration and check the products table." },{status:503});
    return NextResponse.json({success:true,products:(data||[]).filter((p:any)=>role === "admin" || (role === "business_partner" && p.owner_id === userId) || (p.is_active!==false && Number(p.stock)>0))});
  } catch {
    return NextResponse.json({success:false,error:"Products service unavailable"},{status:503});
  }
}

export async function POST(request: Request) {
  const adminAuth=await requireAdmin(request);
  const partnerAuth=adminAuth.user ? null : await requireBusinessPartner(request);
  const user=adminAuth.user || partnerAuth?.user;
  if(!user)return NextResponse.json({success:false,error:"Admin or business partner login required"},{status:403});
  try {
    const body=await request.json();
    const name=String(body.name||"").trim();
    const description=String(body.description||"").trim();
    const price=Number(body.price);
    const stock=Number(body.stock);
    const image_url=typeof body.image_url==="string"&&body.image_url.trim()?body.image_url.trim():null;
    const category=typeof body.category==="string"&&body.category.trim()?body.category.trim():"Halwa";
    if(name.length<2||name.length>160||!Number.isFinite(price)||price<=0||!Number.isInteger(stock)||stock<0)
      return NextResponse.json({success:false,error:"Enter a product name, positive price and whole-number stock (0 or more)."},{status:400});
    const {data,error}=await supabaseAdmin.from("products").insert({name,description,price,stock,image_url,category,is_active:true,owner_id:adminAuth.user ? null : user.id}).select("*").single();
    if(error)return NextResponse.json({success:false,error:"Could not create product. Check the products table columns."},{status:503});
    return NextResponse.json({success:true,product:data},{status:201});
  } catch { return NextResponse.json({success:false,error:"Invalid product request"},{status:400}); }
}

export async function PATCH(request: Request) {
  const adminAuth=await requireAdmin(request);
  const partnerAuth=adminAuth.user ? null : await requireBusinessPartner(request);
  const user=adminAuth.user || partnerAuth?.user;
  if(!user)return NextResponse.json({success:false,error:"Admin or business partner login required"},{status:403});
  try {
    const body=await request.json();
    const id=String(body.id||"");
    if(!id)return NextResponse.json({success:false,error:"Product ID required"},{status:400});
    const patch:Record<string,unknown>={};
    if(body.name!==undefined)patch.name=String(body.name).trim();
    if(body.description!==undefined)patch.description=String(body.description).trim();
    if(body.price!==undefined){const n=Number(body.price);if(!Number.isFinite(n)||n<=0)return NextResponse.json({success:false,error:"Price must be greater than zero"},{status:400});patch.price=n;}
    if(body.stock!==undefined){const n=Number(body.stock);if(!Number.isInteger(n)||n<0)return NextResponse.json({success:false,error:"Stock must be a whole number, 0 or more"},{status:400});patch.stock=n;}
    if(body.is_active!==undefined)patch.is_active=Boolean(body.is_active);
    if(body.image_url!==undefined)patch.image_url=body.image_url||null;
    if(body.category!==undefined)patch.category=String(body.category||"Halwa");
    if(!Object.keys(patch).length)return NextResponse.json({success:false,error:"No changes provided"},{status:400});
    let updateQuery=supabaseAdmin.from("products").update(patch).eq("id",id);
    if(!adminAuth.user) updateQuery=updateQuery.eq("owner_id",user.id) as any;
    const {data,error}=await updateQuery.select("*").single();
    if(error)return NextResponse.json({success:false,error:"Could not update product. Check the products schema."},{status:503});
    return NextResponse.json({success:true,product:data});
  } catch {return NextResponse.json({success:false,error:"Invalid product update"},{status:400});}
}
